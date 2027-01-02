import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { isUniqueViolation } from '@/core/database/postgres-errors';

import { GrantAction } from '../../entities/grant-action.entity';
import { Grant, GRANTS_ROLE_PERMISSION_UNIQUE } from '../../entities/grant.entity';
import { PermissionAction } from '../../entities/permission-action.entity';
import { Permission } from '../../entities/permission.entity';
import { Role } from '../../entities/role.entity';
import { GrantBodyDto } from './dto/grant-body.dto';
import { GrantDto } from './dto/grant.dto';
import { PolicyChangeRunner } from '../common/policy-change.runner';
import {
  RbacActionNotInPermissionException,
  RbacGrantExistsException,
  RbacGrantNotFoundException,
  RbacPermissionNotFoundException,
  RbacRoleNotFoundException,
} from '../common/rbac-admin.exceptions';

/** Resolved `actions` of a body: all, or the permission's action rows. */
type ResolvedActions = { all: true } | { all: false; ids: string[]; names: string[] };

// No @Transactional here: only the runner opens it, so PG errors are translated after the rollback.
@Injectable()
export class RbacGrantsService {
  constructor(
    @InjectRepository(Grant) private readonly grants: Repository<Grant>,
    @InjectRepository(GrantAction) private readonly grantActions: Repository<GrantAction>,
    @InjectRepository(PermissionAction) private readonly actions: Repository<PermissionAction>,
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(Permission) private readonly permissions: Repository<Permission>,
    private readonly runner: PolicyChangeRunner,
  ) {}

  async list(): Promise<GrantDto[]> {
    const [grants, rows] = await Promise.all([
      this.grants.find({ order: { createdAt: 'ASC' } }),
      this.grantActions.find({
        relations: { permissionAction: true },
        select: { grantId: true, permissionAction: { name: true } },
      }),
    ]);
    const byGrant = new Map<string, string[]>();
    for (const { grantId, permissionAction } of rows) {
      byGrant.set(grantId, [...(byGrant.get(grantId) ?? []), permissionAction!.name]);
    }
    return grants.map((grant) => GrantDto.from(grant, byGrant.get(grant.id) ?? []));
  }

  async create(body: GrantBodyDto): Promise<GrantDto> {
    try {
      return await this.runner.run(async () => {
        const actions = await this.resolveGrantActions(body);
        const grant = await this.grants.save(
          this.grants.create({
            roleId: body.roleId,
            permissionId: body.permissionId,
            allActions: actions.all,
          }),
        );
        await this.insertActions(grant.id, actions);
        return GrantDto.from(grant, actions.all ? [] : actions.names);
      });
    } catch (error) {
      throw mapUniqueViolation(error);
    }
  }

  /** Course: replaces the pair and the action list as a whole. */
  async replace(id: string, body: GrantBodyDto): Promise<GrantDto> {
    try {
      return await this.runner.run(async () => {
        await this.findOrFail(id);
        const actions = await this.resolveGrantActions(body);
        await this.grants.update(
          { id },
          {
            roleId: body.roleId,
            permissionId: body.permissionId,
            allActions: actions.all,
            updatedAt: () => 'now()',
          },
        );
        await this.grantActions.delete({ grantId: id });
        await this.insertActions(id, actions);
        return GrantDto.from(await this.findOrFail(id), actions.all ? [] : actions.names);
      });
    } catch (error) {
      throw mapUniqueViolation(error);
    }
  }

  remove(id: string): Promise<void> {
    return this.runner.run(async () => {
      await this.findOrFail(id);
      // grant_actions go with it (ON DELETE CASCADE): they have no meaning without the grant.
      await this.grants.delete({ id });
    });
  }

  private async findOrFail(id: string): Promise<Grant> {
    const grant = await this.grants.findOneBy({ id });
    if (!grant) throw new RbacGrantNotFoundException();
    return grant;
  }

  /**
   * Inside the runner (after the lock): the FK cannot tell that an action belongs to this
   * permission, and the snapshot rejects a foreign one, so this check is the guard.
   */
  private async resolveGrantActions(body: GrantBodyDto): Promise<ResolvedActions> {
    if (!(await this.roles.existsBy({ id: body.roleId }))) throw new RbacRoleNotFoundException();
    if (!(await this.permissions.existsBy({ id: body.permissionId }))) {
      throw new RbacPermissionNotFoundException();
    }
    const names = body.actions ?? [];
    if (names.length === 0) return { all: true };
    const rows = await this.actions.findBy({ permissionId: body.permissionId, name: In(names) });
    if (rows.length !== names.length) throw new RbacActionNotInPermissionException();
    return { all: false, ids: rows.map((row) => row.id), names };
  }

  private async insertActions(grantId: string, actions: ResolvedActions): Promise<void> {
    if (!actions.all) {
      await this.grantActions.insert(
        actions.ids.map((permissionActionId) => ({ grantId, permissionActionId })),
      );
    }
  }
}

function mapUniqueViolation(error: unknown): unknown {
  return isUniqueViolation(error, GRANTS_ROLE_PERMISSION_UNIQUE)
    ? new RbacGrantExistsException()
    : error;
}
