import type { ModulePermission } from './module-permission.types';

export const POLICY_STATE_ID = 1;

export const ROLE_USER = 'user';
export const ROLE_ADMIN = 'admin';
export const ROLE_USER_DESCRIPTION = 'Default role of every registered user';
export const ROLE_ADMIN_DESCRIPTION = 'Manages RBAC and users';

export const RBAC_MANAGE = { permission: 'rbac', action: 'manage' } as const;

export const BOOTSTRAP_PERMISSIONS = {
  rbac: ['manage'],
  users: ['read', 'read_any', 'update', 'update_any', 'delete', 'delete_any', 'list'],
} as const;

export const USER_ROLE_ACTIONS = ['read', 'update', 'delete'] as const;

/** Feature permissions added at startup when missing, on a new and on an existing database.
 * `admin` gets all actions, `user` gets `userActions`; an existing permission is never touched. */
export const MODULE_PERMISSIONS: readonly ModulePermission[] = [
  {
    name: 'transformations',
    actions: ['convert', 'history', 'history_any', 'download', 'download_any'],
    userActions: ['convert', 'history', 'download'],
  },
];

/** Names the code looks up (activation, bootstrap, @RequirePermission): never renamed or deleted.
 * Every bootstrap and module permission becomes reserved automatically. */
export const RESERVED_ROLE_NAMES: readonly string[] = [ROLE_USER, ROLE_ADMIN];
export const RESERVED_PERMISSION_NAMES: readonly string[] = [
  ...Object.keys(BOOTSTRAP_PERMISSIONS),
  ...MODULE_PERMISSIONS.map(({ name }) => name),
];
