import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { IsolationLevel, Propagation, Transactional } from 'typeorm-transactional';

import { WITH_ROW_LOCK } from '@/core/database/row-lock';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { GrantAction } from '../entities/grant-action.entity';
import { Grant } from '../entities/grant.entity';
import { PermissionAction } from '../entities/permission-action.entity';
import { Permission } from '../entities/permission.entity';
import { RbacPolicyState } from '../entities/rbac-policy-state.entity';
import { Role } from '../entities/role.entity';
import { UserRole } from '../entities/user-role.entity';
import {
  BOOTSTRAP_PERMISSIONS,
  POLICY_STATE_ID,
  RBAC_MANAGE,
  ROLE_ADMIN,
  ROLE_ADMIN_DESCRIPTION,
  ROLE_USER,
  ROLE_USER_DESCRIPTION,
  USER_ROLE_ACTIONS,
} from '../rbac.constants';
import type { ModulePermission } from '../module-permission.types';
import type { PolicyRows } from '../rbac.types';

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
    private readonly users: UsersService,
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

  /** Course: the configuration is empty when there is no role at all. */
  async isConfigEmpty(): Promise<boolean> {
    return (await this.roles.count()) === 0;
  }

  /** Course bootstrap: admin ← rbac and users with all actions; user ← users@read/update/delete. */
  async seedDefaults(): Promise<void> {
    const names = Object.keys(BOOTSTRAP_PERMISSIONS) as (keyof typeof BOOTSTRAP_PERMISSIONS)[];
    // orIgnore: a permission may outlive its roles; its id is reused, never duplicated.
    await this.permissions
      .createQueryBuilder()
      .insert()
      .values(names.map((name) => ({ name })))
      .orIgnore()
      .execute();
    const permissions = await this.permissions.find({
      where: { name: In(names) },
      select: { id: true, name: true },
    });
    const permissionId = new Map(permissions.map((p) => [p.name, p.id]));
    await this.permissionActions
      .createQueryBuilder()
      .insert()
      .values(
        names.flatMap((name) =>
          (BOOTSTRAP_PERMISSIONS[name] as readonly string[]).map((action) => ({
            permissionId: permissionId.get(name),
            name: action,
          })),
        ),
      )
      .orIgnore()
      .execute();
    const usersActions = await this.permissionActions.find({
      where: { permissionId: permissionId.get('users'), name: In([...USER_ROLE_ACTIONS]) },
      select: { id: true },
    });

    const [user, admin] = await this.roles.save([
      { name: ROLE_USER, description: ROLE_USER_DESCRIPTION },
      { name: ROLE_ADMIN, description: ROLE_ADMIN_DESCRIPTION },
    ]);
    const [userGrant] = await this.grants.save([
      { roleId: user.id, permissionId: permissionId.get('users'), allActions: false },
      { roleId: admin.id, permissionId: permissionId.get('rbac'), allActions: true },
      { roleId: admin.id, permissionId: permissionId.get('users'), allActions: true },
    ]);
    await this.grantActions.insert(
      usersActions.map((a) => ({ grantId: userGrant.id, permissionActionId: a.id })),
    );
  }

  async roleExists(name: string): Promise<boolean> {
    return this.roles.existsBy({ name });
  }

  /** Creates the permission with its default grants; an existing one (even edited) is left alone → false.
   * Runs in the caller's transaction, under lockState(). */
  async seedModulePermission(permission: ModulePermission): Promise<boolean> {
    const inserted = await this.permissions
      .createQueryBuilder()
      .insert()
      .values({ name: permission.name })
      .orIgnore()
      .returning(['id'])
      .execute();
    const [created] = inserted.raw as { id: string }[];
    if (!created) {
      return false;
    }
    const actions = await this.permissionActions.save(
      permission.actions.map((name) => ({ permissionId: created.id, name })),
    );
    const roles = await this.roles.find({
      where: { name: In([ROLE_USER, ROLE_ADMIN]) },
      select: { id: true, name: true },
    });
    const grants = await this.grants.save(
      roles.map(({ id, name }) => ({
        roleId: id,
        permissionId: created.id,
        allActions: name === ROLE_ADMIN,
      })),
    );
    const userActions = actions.filter(({ name }) => permission.userActions.includes(name));
    await this.grantActions.insert(
      grants
        .filter(({ allActions }) => !allActions)
        .flatMap((grant) =>
          userActions.map((action) => ({ grantId: grant.id, permissionActionId: action.id })),
        ),
    );
    return true;
  }

  /** Same rule as isAllowed(): a grant on `rbac` with all actions or with `manage`; active users only. */
  async hasActiveRbacManager(): Promise<boolean> {
    const [row] = await this.userRoles.query<{ found: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1 FROM "user_roles" ur
         JOIN "users" u ON u."id" = ur."user_id" AND u."status" = $1
         JOIN "grants" g ON g."role_id" = ur."role_id"
         JOIN "permissions" p ON p."id" = g."permission_id" AND p."name" = $2
         WHERE g."all_actions" OR EXISTS (
           SELECT 1 FROM "grant_actions" ga
           JOIN "permission_actions" pa ON pa."id" = ga."permission_action_id"
           WHERE ga."grant_id" = g."id" AND pa."name" = $3
         )
       ) AS "found"`,
      [UserStatus.Active, RBAC_MANAGE.permission, RBAC_MANAGE.action],
    );
    return row.found;
  }

  /** null: no such user. */
  async findUserStatus(userId: string): Promise<UserStatus | null> {
    return (await this.users.findStatusById(userId))?.status ?? null;
  }

  /** true if the link was created; an existing link or a missing role → false. */
  async assignRole(userId: string, roleName: string): Promise<boolean> {
    const rows = await this.userRoles.query<{ user_id: string }[]>(
      `INSERT INTO "user_roles" ("user_id", "role_id")
       SELECT $1, r."id" FROM "roles" r WHERE r."name" = $2
       ON CONFLICT ("user_id", "role_id") DO NOTHING
       RETURNING "user_id"`,
      [userId, roleName],
    );
    return rows.length > 0;
  }

  async hasRole(userId: string, roleName: string): Promise<boolean> {
    const rows = await this.userRoles.query<unknown[]>(
      `SELECT 1 FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id"
       WHERE ur."user_id" = $1 AND r."name" = $2`,
      [userId, roleName],
    );
    return rows.length > 0;
  }

  /** Pending users get nothing: their role comes on activation. Returns how many got the role. */
  async assignRoleToActiveUsersWithoutRoles(roleName: string): Promise<number> {
    const rows = await this.userRoles.query<{ user_id: string }[]>(
      `INSERT INTO "user_roles" ("user_id", "role_id")
       SELECT u."id", r."id" FROM "users" u JOIN "roles" r ON r."name" = $1
       WHERE u."status" = $2
         AND NOT EXISTS (SELECT 1 FROM "user_roles" ur WHERE ur."user_id" = u."id")
       ON CONFLICT ("user_id", "role_id") DO NOTHING
       RETURNING "user_id"`,
      [roleName, UserStatus.Active],
    );
    return rows.length;
  }
}

// The migration seeds the row; without it there is no policy to trust.
function versionOf(row: Pick<RbacPolicyState, 'version'> | null | undefined): number {
  if (!row) {
    throw new Error('rbac_policy_state row is missing');
  }
  return row.version;
}
