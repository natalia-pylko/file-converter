import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { IsolationLevel, Propagation, Transactional } from 'typeorm-transactional';

import { WITH_ROW_LOCK } from '@/core/database/row-lock';

import { GrantAction } from './entities/grant-action.entity';
import { Grant } from './entities/grant.entity';
import { PermissionAction } from './entities/permission-action.entity';
import { Permission } from './entities/permission.entity';
import { RbacPolicyState } from './entities/rbac-policy-state.entity';
import { Role } from './entities/role.entity';
import { UserRole } from './entities/user-role.entity';
import { POLICY_STATE_ID } from './rbac.constants';
import type { PolicyRows } from './rbac.types';

@Injectable()
export class RbacPolicyRepository {
  constructor(
    @InjectRepository(RbacPolicyState) private readonly state: Repository<RbacPolicyState>,
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(Permission) private readonly permissions: Repository<Permission>,
    @InjectRepository(PermissionAction)
    private readonly permissionActions: Repository<PermissionAction>,
    @InjectRepository(Grant) private readonly grants: Repository<Grant>,
    @InjectRepository(GrantAction) private readonly grantActions: Repository<GrantAction>,
    @InjectRepository(UserRole) private readonly userRoles: Repository<UserRole>,
  ) {}

  /** The cheap check before every access decision. */
  async readVersion(): Promise<number> {
    const row = await this.state.findOne({
      where: { id: POLICY_STATE_ID },
      select: { id: true, version: true },
    });
    return versionOf(row);
  }

  /** One REPEATABLE READ snapshot: the version and the rows come from the same moment. */
  // REQUIRES_NEW: inside a caller's write transaction the isolation level is ignored and uncommitted rows leak in.
  @Transactional({
    isolationLevel: IsolationLevel.REPEATABLE_READ,
    propagation: Propagation.REQUIRES_NEW,
  })
  async readSnapshotRows(): Promise<{ version: number; rows: PolicyRows }> {
    const version = await this.readVersion();
    const rows: PolicyRows = {
      roles: await this.roles.find({ select: { id: true } }),
      permissions: await this.permissions.find({ select: { id: true, name: true } }),
      permissionActions: await this.permissionActions.find({
        select: { id: true, permissionId: true, name: true },
      }),
      grants: await this.grants.find({
        select: { id: true, roleId: true, permissionId: true, allActions: true },
      }),
      grantActions: await this.grantActions.find({
        select: { grantId: true, permissionActionId: true },
      }),
      userRoles: await this.userRoles.find({ select: { userId: true, roleId: true } }),
    };
    return { version, rows };
  }

  /** FOR UPDATE on the version row: RBAC writers take turns until COMMIT. Needs @Transactional. */
  async lockState(): Promise<number> {
    const row = await this.state.findOne({
      where: { id: POLICY_STATE_ID },
      select: { id: true, version: true },
      lock: WITH_ROW_LOCK,
    });
    return versionOf(row);
  }

  /** Runs in the caller's transaction; a raw UPDATE skips @UpdateDateColumn, so updated_at is explicit. */
  async bumpVersion(): Promise<number> {
    const result = await this.state
      .createQueryBuilder()
      .update()
      .set({ version: () => 'version + 1', updatedAt: () => 'now()' })
      .where('id = :id', { id: POLICY_STATE_ID })
      .returning(['version'])
      .execute();
    const [row] = result.raw as { version: string }[];
    return versionOf(row && { version: Number(row.version) });
  }
}

// The migration seeds the row; without it there is no policy to trust.
function versionOf(row: Pick<RbacPolicyState, 'version'> | null | undefined): number {
  if (!row) {
    throw new Error('rbac_policy_state row is missing');
  }
  return row.version;
}
