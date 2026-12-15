import type { PolicySnapshot } from '../rbac.types';

/** Union of the user's roles: one grant with all actions or with this action is enough. */
export function isAllowed(
  snapshot: PolicySnapshot,
  userId: string,
  permission: string,
  action: string,
): boolean {
  const roleIds = snapshot.rolesByUser.get(userId) ?? [];
  return roleIds.some((roleId) => {
    const rule = snapshot.grantsByRole.get(roleId)?.get(permission);
    return rule !== undefined && (rule.allActions || rule.actions.has(action));
  });
}
