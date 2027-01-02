import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { isRestrictViolation, isUniqueViolation } from '@/core/database/postgres-errors';

import { GRANT_ACTIONS_PERMISSION_ACTION_FK } from '../../entities/grant-action.entity';
import { GRANTS_PERMISSION_FK } from '../../entities/grant.entity';
import { PermissionAction } from '../../entities/permission-action.entity';
import { Permission, PERMISSIONS_NAME_UNIQUE } from '../../entities/permission.entity';
import { RESERVED_PERMISSION_NAMES } from '../../rbac.constants';
import { PermissionBodyDto } from './dto/permission-body.dto';
import { PermissionDto } from './dto/permission.dto';
import { PolicyChangeRunner } from '../common/policy-change.runner';
import {
  RbacActionInUseException,
  RbacInUseException,
  RbacNameTakenException,
  RbacPermissionNotFoundException,
  RbacReservedNameException,
} from '../common/rbac-admin.exceptions';

// No @Transactional here: only the runner opens it, so PG errors are translated after the rollback.
@Injectable()
export class RbacPermissionsService {
  constructor(
    @InjectRepository(Permission) private readonly permissions: Repository<Permission>,
    @InjectRepository(PermissionAction) private readonly actions: Repository<PermissionAction>,
    private readonly runner: PolicyChangeRunner,
  ) {}

  async list(): Promise<PermissionDto[]> {
    const [permissions, actions] = await Promise.all([
      this.permissions.find({ order: { name: 'ASC' } }),
      this.actions.find({ select: { permissionId: true, name: true } }),
    ]);
    const byPermission = new Map<string, string[]>();
    for (const { permissionId, name } of actions) {
      byPermission.set(permissionId, [...(byPermission.get(permissionId) ?? []), name]);
    }
    return permissions.map((p) => PermissionDto.from(p, byPermission.get(p.id) ?? []));
  }

  async create(body: PermissionBodyDto): Promise<PermissionDto> {
    try {
      return await this.runner.run(async () => {
        const permission = await this.permissions.save(
          this.permissions.create({ name: body.name, description: body.description ?? null }),
        );
        await this.insertActions(permission.id, body.actions);
        return PermissionDto.from(permission, body.actions);
      });
    } catch (error) {
      throw mapUniqueViolation(error);
    }
  }

  /** Course: the action set is replaced; an action listed in a grant cannot go (409). */
  async replace(id: string, body: PermissionBodyDto): Promise<PermissionDto> {
    try {
      return await this.runner.run(async () => {
        const permission = await this.findOrFail(id);
        // The action set of a system permission may still change; its name may not.
        if (RESERVED_PERMISSION_NAMES.includes(permission.name) && body.name !== permission.name) {
          throw new RbacReservedNameException();
        }
        permission.name = body.name;
        permission.description = body.description ?? null;
        await this.permissions.save(permission);

        const current = (await this.actions.findBy({ permissionId: id })).map((a) => a.name);
        const removed = current.filter((name) => !body.actions.includes(name));
        if (removed.length > 0) {
          // RESTRICT from grant_actions; all-actions grants hold no rows, so they just lose it.
          await this.actions.delete({ permissionId: id, name: In(removed) });
        }
        const added = body.actions.filter((name) => !current.includes(name));
        await this.insertActions(id, added);
        if (removed.length + added.length > 0) {
          // The action set is part of the resource: save() skips UPDATE when only actions changed.
          await this.permissions.update({ id }, { updatedAt: () => 'now()' });
        }
        return PermissionDto.from(await this.findOrFail(id), body.actions);
      });
    } catch (error) {
      if (isRestrictViolation(error, GRANT_ACTIONS_PERMISSION_ACTION_FK)) {
        throw new RbacActionInUseException();
      }
      throw mapUniqueViolation(error);
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await this.runner.run(async () => {
        if (RESERVED_PERMISSION_NAMES.includes((await this.findOrFail(id)).name)) {
          throw new RbacReservedNameException();
        }
        // Actions first (they RESTRICT the permission); a grant on it stops either delete.
        await this.actions.delete({ permissionId: id });
        await this.permissions.delete({ id });
      });
    } catch (error) {
      if (
        isRestrictViolation(error, GRANT_ACTIONS_PERMISSION_ACTION_FK) ||
        isRestrictViolation(error, GRANTS_PERMISSION_FK)
      ) {
        throw new RbacInUseException();
      }
      throw mapUniqueViolation(error);
    }
  }

  private async findOrFail(id: string): Promise<Permission> {
    const permission = await this.permissions.findOneBy({ id });
    if (!permission) throw new RbacPermissionNotFoundException();
    return permission;
  }

  private async insertActions(permissionId: string, names: readonly string[]): Promise<void> {
    if (names.length > 0) {
      await this.actions.insert(names.map((name) => ({ permissionId, name })));
    }
  }
}

function mapUniqueViolation(error: unknown): unknown {
  return isUniqueViolation(error, PERMISSIONS_NAME_UNIQUE) ? new RbacNameTakenException() : error;
}
