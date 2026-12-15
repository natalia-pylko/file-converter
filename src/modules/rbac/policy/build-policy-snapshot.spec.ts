import { buildPolicySnapshot } from './build-policy-snapshot';
import { SnapshotIntegrityError } from '../rbac.exceptions';
import type { PolicyRows } from '../rbac.types';

const rows = (): PolicyRows => ({
  roles: [{ id: 'r-user' }, { id: 'r-admin' }],
  permissions: [
    { id: 'p-users', name: 'users' },
    { id: 'p-files', name: 'files' },
  ],
  permissionActions: [
    { id: 'a-read', permissionId: 'p-users', name: 'read' },
    { id: 'a-list', permissionId: 'p-users', name: 'list' },
    { id: 'a-upload', permissionId: 'p-files', name: 'upload' },
  ],
  grants: [
    { id: 'g-user', roleId: 'r-user', permissionId: 'p-users', allActions: false },
    { id: 'g-admin', roleId: 'r-admin', permissionId: 'p-users', allActions: true },
  ],
  grantActions: [{ grantId: 'g-user', permissionActionId: 'a-read' }],
  userRoles: [
    { userId: 'u1', roleId: 'r-user' },
    { userId: 'u1', roleId: 'r-admin' },
  ],
});

const reasonOf = (input: PolicyRows): string => {
  try {
    buildPolicySnapshot(input, 1);
  } catch (error) {
    expect(error).toBeInstanceOf(SnapshotIntegrityError);
    return (error as SnapshotIntegrityError).reason;
  }
  throw new Error('expected SnapshotIntegrityError');
};

describe('buildPolicySnapshot', () => {
  it('maps users to role ids and roles to permission rules', () => {
    const snapshot = buildPolicySnapshot(rows(), 7);

    expect(snapshot.version).toBe(7);
    expect(snapshot.rolesByUser.get('u1')).toEqual(['r-user', 'r-admin']);
    expect(snapshot.grantsByRole.get('r-user')?.get('users')).toEqual({
      allActions: false,
      actions: new Set(['read']),
    });
    expect(snapshot.grantsByRole.get('r-admin')?.get('users')).toEqual({ allActions: true });
  });

  it('an empty configuration is a valid snapshot that allows nothing', () => {
    const empty: PolicyRows = {
      roles: [],
      permissions: [],
      permissionActions: [],
      grants: [],
      grantActions: [],
      userRoles: [],
    };

    const snapshot = buildPolicySnapshot(empty, 0);

    expect(snapshot.rolesByUser.size).toBe(0);
    expect(snapshot.grantsByRole.size).toBe(0);
  });

  it('the snapshot, its role lists and rules are frozen', () => {
    const snapshot = buildPolicySnapshot(rows(), 1);

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.rolesByUser.get('u1'))).toBe(true);
    expect(Object.isFrozen(snapshot.grantsByRole.get('r-user')?.get('users'))).toBe(true);
  });

  it.each<[string, (r: PolicyRows) => void]>([
    ['grant_unknown_role', (r) => (r.grants[0].roleId = 'r-missing')],
    ['grant_unknown_permission', (r) => (r.grants[0].permissionId = 'p-missing')],
    ['all_actions_grant_has_actions', (r) => (r.grants[0].allActions = true)],
    ['grant_without_actions', (r) => (r.grantActions = [])],
    ['grant_action_unknown_action', (r) => (r.grantActions[0].permissionActionId = 'a-missing')],
    ['grant_action_foreign_permission', (r) => (r.grantActions[0].permissionActionId = 'a-upload')],
    ['grant_action_unknown_grant', (r) => (r.grantActions[0].grantId = 'g-missing')],
    ['user_role_unknown_role', (r) => (r.userRoles[0].roleId = 'r-missing')],
    [
      'grant_duplicate',
      (r) =>
        r.grants.push({
          id: 'g-dup',
          roleId: 'r-admin',
          permissionId: 'p-users',
          allActions: true,
        }),
    ],
  ])('%s → SnapshotIntegrityError without data in the reason', (reason, breakRows) => {
    const input = rows();
    breakRows(input);

    expect(reasonOf(input)).toBe(reason);
  });
});
