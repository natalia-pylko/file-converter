export const POLICY_STATE_ID = 1;

export const ROLE_USER = 'user';
export const ROLE_ADMIN = 'admin';

export const RBAC_MANAGE = { permission: 'rbac', action: 'manage' } as const;

export const BOOTSTRAP_PERMISSIONS = {
  rbac: ['manage'],
  users: ['read', 'read_any', 'update', 'update_any', 'delete', 'delete_any', 'list'],
} as const;

export const USER_ROLE_ACTIONS = ['read', 'update', 'delete'] as const;
