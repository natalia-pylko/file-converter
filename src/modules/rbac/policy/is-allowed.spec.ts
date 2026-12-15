import { isAllowed } from './is-allowed';
import type { GrantRule, PolicySnapshot } from '../rbac.types';

// Course 2.1.3 example: `user` has read/update/delete on users, `admin` has all actions.
const snapshot: PolicySnapshot = {
  version: 1,
  rolesByUser: new Map([
    ['owner', ['user']],
    ['manager', ['user', 'lister']],
    ['root', ['admin']],
  ]),
  grantsByRole: new Map<string, Map<string, GrantRule>>([
    [
      'user',
      new Map<string, GrantRule>([
        ['users', { allActions: false, actions: new Set(['read', 'update', 'delete']) }],
      ]),
    ],
    [
      'lister',
      new Map<string, GrantRule>([['users', { allActions: false, actions: new Set(['list']) }]]),
    ],
    ['admin', new Map<string, GrantRule>([['users', { allActions: true }]])],
  ]),
};

describe('isAllowed', () => {
  it('user reads the profile', () => {
    expect(isAllowed(snapshot, 'owner', 'users', 'read')).toBe(true);
  });

  it('user does not get list', () => {
    expect(isAllowed(snapshot, 'owner', 'users', 'list')).toBe(false);
  });

  it('two roles: the union gives list', () => {
    expect(isAllowed(snapshot, 'manager', 'users', 'list')).toBe(true);
    expect(isAllowed(snapshot, 'manager', 'users', 'read')).toBe(true);
  });

  it('admin with all_actions gets delete_any and a future action', () => {
    expect(isAllowed(snapshot, 'root', 'users', 'delete_any')).toBe(true);
    expect(isAllowed(snapshot, 'root', 'users', 'added_later')).toBe(true);
  });

  it('no roles → false', () => {
    expect(isAllowed(snapshot, 'stranger', 'users', 'read')).toBe(false);
  });

  it('an unknown permission → false, even for all_actions', () => {
    expect(isAllowed(snapshot, 'root', 'files', 'read')).toBe(false);
  });
});
