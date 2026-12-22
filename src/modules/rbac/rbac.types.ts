import type { GrantAction } from './entities/grant-action.entity';
import type { Grant } from './entities/grant.entity';
import type { PermissionAction } from './entities/permission-action.entity';
import type { Permission } from './entities/permission.entity';
import type { Role } from './entities/role.entity';
import type { UserRole } from './entities/user-role.entity';
import type { BOOTSTRAP_PERMISSIONS } from './rbac.constants';

/** Flat rows of the six RBAC tables, only the columns the snapshot needs. */
export interface PolicyRows {
  roles: Pick<Role, 'id'>[];
  permissions: Pick<Permission, 'id' | 'name'>[];
  permissionActions: Pick<PermissionAction, 'id' | 'permissionId' | 'name'>[];
  grants: Pick<Grant, 'id' | 'roleId' | 'permissionId' | 'allActions'>[];
  grantActions: Pick<GrantAction, 'grantId' | 'permissionActionId'>[];
  userRoles: Pick<UserRole, 'userId' | 'roleId'>[];
}

export interface ModulePermission {
  readonly name: string;
  readonly actions: readonly string[];
  /** The part of `actions` granted to the default `user` role. */
  readonly userActions: readonly string[];
}

export type GrantRule =
  | { readonly allActions: true }
  | { readonly allActions: false; readonly actions: ReadonlySet<string> };

export interface PolicySnapshot {
  readonly version: number;
  /** userId → roleIds */
  readonly rolesByUser: ReadonlyMap<string, readonly string[]>;
  /** roleId → permissionName → rule */
  readonly grantsByRole: ReadonlyMap<string, ReadonlyMap<string, GrantRule>>;
}

export type UsersAction = (typeof BOOTSTRAP_PERMISSIONS)['users'][number];
export type UsersAnyAction = Extract<UsersAction, `${string}_any`>;
