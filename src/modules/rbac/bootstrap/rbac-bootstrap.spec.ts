import { Logger } from '@nestjs/common';

import { UserStatus } from '@/modules/users/user-status.enum';

import { RbacAudit } from '../rbac-audit';
import { RbacBootstrap } from './rbac-bootstrap';
import type { RbacPolicyRepository } from '../policy/rbac-policy.repository';
import type { RbacSettings } from '../rbac-settings';
import type { RbacSnapshotStore } from '../policy/rbac-snapshot.store';

// Unit tests have no transactional context; the real wrapper is checked in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

const ADMIN_ID = '0b6f3a52-6a0e-4a43-9d36-2a3c8f1d7e11';

describe('RbacBootstrap', () => {
  let calls: string[];
  let repository: Record<
    | 'lockState'
    | 'isConfigEmpty'
    | 'seedDefaults'
    | 'hasActiveRbacManager'
    | 'findUserStatus'
    | 'assignRole'
    | 'assignRoleToActiveUsersWithoutRoles'
    | 'roleExists'
    | 'seedModulePermission'
    | 'bumpVersion',
    jest.Mock
  >;
  let store: { reload: jest.Mock };
  let settings: { bootstrapAdminUserId?: string };
  let bootstrap: RbacBootstrap;
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  const tracked = (name: string, value: unknown) =>
    jest.fn(() => {
      calls.push(name);
      return Promise.resolve(value);
    });

  const given = (state: {
    empty: boolean;
    hasManager: boolean;
    status?: UserStatus | null;
    inserted?: boolean;
    /** The re-check after assigning the admin; true unless the admin role lacks rbac@manage. */
    managerAfterAssign?: boolean;
  }) => {
    repository.isConfigEmpty = tracked('isConfigEmpty', state.empty);
    const managerChecks = [state.hasManager, state.managerAfterAssign ?? true];
    repository.hasActiveRbacManager = jest.fn(() => {
      calls.push('hasActiveRbacManager');
      return Promise.resolve(managerChecks.shift() ?? true);
    });
    repository.findUserStatus = tracked('findUserStatus', state.status ?? null);
    repository.assignRole = tracked('assignRole', state.inserted ?? true);
  };

  beforeEach(() => {
    calls = [];
    repository = {
      lockState: tracked('lockState', 3),
      isConfigEmpty: jest.fn(),
      seedDefaults: tracked('seedDefaults', undefined),
      hasActiveRbacManager: jest.fn(),
      findUserStatus: jest.fn(),
      assignRole: jest.fn(),
      assignRoleToActiveUsersWithoutRoles: tracked('assignRoleToActiveUsersWithoutRoles', 2),
      roleExists: tracked('roleExists', true),
      seedModulePermission: tracked('seedModulePermission', false),
      bumpVersion: tracked('bumpVersion', 4),
    };
    store = { reload: tracked('reload', {}) };
    settings = { bootstrapAdminUserId: ADMIN_ID };
    bootstrap = new RbacBootstrap(
      repository as unknown as RbacPolicyRepository,
      store as unknown as RbacSnapshotStore,
      settings as RbacSettings,
      new RbacAudit(),
    );
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('empty config: lock → seed → admin → user for the rest → one bump → snapshot load', async () => {
    given({ empty: true, hasManager: false, status: UserStatus.Active });

    await bootstrap.onApplicationBootstrap();

    expect(calls).toEqual([
      'lockState',
      'isConfigEmpty',
      'seedDefaults',
      'roleExists',
      'seedModulePermission',
      'hasActiveRbacManager',
      'findUserStatus',
      'assignRole',
      'hasActiveRbacManager',
      'assignRoleToActiveUsersWithoutRoles',
      'bumpVersion',
      'reload',
    ]);
    expect(repository.assignRole).toHaveBeenCalledWith(ADMIN_ID, 'admin');
    expect(repository.assignRoleToActiveUsersWithoutRoles).toHaveBeenCalledWith('user');
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'rbac_bootstrap_admin_assigned', userId: ADMIN_ID }),
    );
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'rbac_bootstrap_seeded', usersAssigned: 2 }),
    );
  });

  it('config exists and an active manager exists → nothing changes, no bump', async () => {
    given({ empty: false, hasManager: true });

    await bootstrap.onApplicationBootstrap();

    expect(calls).toEqual([
      'lockState',
      'isConfigEmpty',
      'roleExists',
      'seedModulePermission',
      'hasActiveRbacManager',
      'reload',
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('existing config, new module permission → seeded, one bump', async () => {
    given({ empty: false, hasManager: true });
    repository.seedModulePermission = tracked('seedModulePermission', true);

    await bootstrap.onApplicationBootstrap();

    expect(repository.seedModulePermission).toHaveBeenCalledWith({
      name: 'transformations',
      actions: ['convert', 'history', 'history_any', 'download', 'download_any'],
      userActions: ['convert', 'history', 'download'],
    });
    expect(repository.bumpVersion).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'rbac_module_permission_seeded',
        permission: 'transformations',
      }),
    );
  });

  it('no `user` role → the module permission is skipped with a warning, no bump', async () => {
    given({ empty: false, hasManager: true });
    repository.roleExists = tracked('roleExists', false);

    await bootstrap.onApplicationBootstrap();

    expect(repository.seedModulePermission).not.toHaveBeenCalled();
    expect(repository.bumpVersion).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'rbac_module_permission_skipped',
        permission: 'transformations',
      }),
    );
  });

  it('safety net: config exists, no manager, env user active → admin + one bump, no user roles', async () => {
    given({ empty: false, hasManager: false, status: UserStatus.Active });

    await bootstrap.onApplicationBootstrap();

    expect(repository.seedDefaults).not.toHaveBeenCalled();
    expect(repository.assignRoleToActiveUsersWithoutRoles).not.toHaveBeenCalled();
    expect(repository.bumpVersion).toHaveBeenCalledTimes(1);
  });

  it('safety net: the env user already has admin (not inserted) → no bump', async () => {
    given({ empty: false, hasManager: false, status: UserStatus.Active, inserted: false });

    await bootstrap.onApplicationBootstrap();

    expect(repository.bumpVersion).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: 'rbac_bootstrap_admin_assigned' }),
    );
  });

  it.each([
    ['not_configured', undefined, null],
    ['user_not_found', ADMIN_ID, null],
    ['user_not_active', ADMIN_ID, UserStatus.Pending],
  ] as const)('skip reason %s → warn, no admin, no bump', async (reason, userId, status) => {
    settings.bootstrapAdminUserId = userId;
    given({ empty: false, hasManager: false, status });

    await bootstrap.onApplicationBootstrap();

    expect(repository.assignRole).not.toHaveBeenCalled();
    expect(repository.bumpVersion).not.toHaveBeenCalled();
    const expected = {
      event: 'rbac_bootstrap_admin_skipped',
      reason,
      message: expect.any(String) as string,
      ...(userId ? { userId } : {}),
    };
    expect(warn).toHaveBeenCalledWith(expected);
    expect(store.reload).toHaveBeenCalled();
  });

  it('skip on an empty config still seeds, gives `user` and bumps once', async () => {
    settings.bootstrapAdminUserId = undefined;
    given({ empty: true, hasManager: false });

    await bootstrap.onApplicationBootstrap();

    expect(repository.assignRoleToActiveUsersWithoutRoles).toHaveBeenCalledTimes(1);
    expect(repository.bumpVersion).toHaveBeenCalledTimes(1);
  });

  it('seed failure → rbac_bootstrap_failed, no bump, the snapshot still loads', async () => {
    given({ empty: true, hasManager: false });
    repository.seedDefaults.mockRejectedValue(new Error('relation does not exist'));

    await expect(bootstrap.onApplicationBootstrap()).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'rbac_bootstrap_failed', errorName: 'Error' }),
      expect.any(String),
    );
    expect(repository.bumpVersion).not.toHaveBeenCalled();
    expect(store.reload).toHaveBeenCalled();
  });

  it('snapshot load failure does not throw', async () => {
    given({ empty: false, hasManager: true });
    store.reload.mockRejectedValue(new Error('rbac_snapshot'));

    await expect(bootstrap.onApplicationBootstrap()).resolves.toBeUndefined();
  });
});
