import { SnapshotIntegrityError } from '../rbac.exceptions';
import type { GrantRule, PolicyRows, PolicySnapshot } from '../rbac.types';

/** Builds an immutable snapshot; any broken link throws instead of silently dropping a rule. */
export function buildPolicySnapshot(rows: PolicyRows, version: number): PolicySnapshot {
  const roleIds = new Set(rows.roles.map((role) => role.id));
  const permissionNames = new Map(rows.permissions.map((p) => [p.id, p.name]));
  const actionsById = new Map(rows.permissionActions.map((a) => [a.id, a]));
  const grantIds = new Set(rows.grants.map((grant) => grant.id));

  const actionIdsByGrant = new Map<string, string[]>();
  for (const { grantId, permissionActionId } of rows.grantActions) {
    if (!grantIds.has(grantId)) {
      throw new SnapshotIntegrityError('grant_action_unknown_grant');
    }
    const list = actionIdsByGrant.get(grantId) ?? [];
    list.push(permissionActionId);
    actionIdsByGrant.set(grantId, list);
  }

  const grantsByRole = new Map<string, Map<string, GrantRule>>();
  for (const grant of rows.grants) {
    const permissionName = permissionNames.get(grant.permissionId);
    if (!roleIds.has(grant.roleId)) {
      throw new SnapshotIntegrityError('grant_unknown_role');
    }
    if (permissionName === undefined) {
      throw new SnapshotIntegrityError('grant_unknown_permission');
    }
    const byPermission = grantsByRole.get(grant.roleId) ?? new Map<string, GrantRule>();
    if (byPermission.has(permissionName)) {
      throw new SnapshotIntegrityError('grant_duplicate');
    }
    byPermission.set(
      permissionName,
      toRule(grant, actionIdsByGrant.get(grant.id) ?? [], actionsById),
    );
    grantsByRole.set(grant.roleId, byPermission);
  }

  const rolesByUser = new Map<string, string[]>();
  for (const { userId, roleId } of rows.userRoles) {
    if (!roleIds.has(roleId)) {
      throw new SnapshotIntegrityError('user_role_unknown_role');
    }
    rolesByUser.set(userId, [...(rolesByUser.get(userId) ?? []), roleId]);
  }

  return Object.freeze({
    version,
    rolesByUser: new Map([...rolesByUser].map(([userId, ids]) => [userId, Object.freeze(ids)])),
    grantsByRole: grantsByRole as ReadonlyMap<string, ReadonlyMap<string, GrantRule>>,
  });
}

function toRule(
  grant: PolicyRows['grants'][number],
  actionIds: string[],
  actionsById: Map<string, PolicyRows['permissionActions'][number]>,
): GrantRule {
  if (grant.allActions) {
    if (actionIds.length > 0) {
      throw new SnapshotIntegrityError('all_actions_grant_has_actions');
    }
    return Object.freeze({ allActions: true });
  }
  if (actionIds.length === 0) {
    throw new SnapshotIntegrityError('grant_without_actions');
  }
  const actions = new Set<string>();
  for (const id of actionIds) {
    const action = actionsById.get(id);
    if (action === undefined) {
      throw new SnapshotIntegrityError('grant_action_unknown_action');
    }
    if (action.permissionId !== grant.permissionId) {
      throw new SnapshotIntegrityError('grant_action_foreign_permission');
    }
    actions.add(action.name);
  }
  return Object.freeze({ allActions: false, actions });
}
