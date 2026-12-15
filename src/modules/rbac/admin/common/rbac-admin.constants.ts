export const ADMIN_RBAC_PATH = 'admin/rbac';

/** Course 2.1.3: names of roles, permissions and actions after trim + lower-case. */
export const RBAC_NAME_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;
export const RBAC_NAME_MAX = 64;
export const RBAC_DESCRIPTION_MAX = 500;
export const RBAC_ACTIONS_MAX = 64;

export const RBAC_NAME_MESSAGE =
  'must start with a letter and contain only a-z, 0-9, ".", "_", "-" (1-64 characters)';

/** Class metadata: which entity an admin controller changes, for the audit log. */
export const RBAC_ENTITY = 'rbac:entity';
export const RBAC_USER_ROLES_MAX = 100;
