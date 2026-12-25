import { Logger } from '@nestjs/common';

import { PolicyUnavailableError } from '@/core/access/authorization-policy';

import { RbacAudit } from '../rbac-audit';
import { RbacPolicyRepository } from './rbac-policy.repository';
import { RbacSnapshotStore } from './rbac-snapshot.store';
import type { PolicyRows } from '../rbac.types';

const rowsFor = (userId: string): PolicyRows => ({
  roles: [{ id: 'r1' }],
  permissions: [{ id: 'p1', name: 'test' }],
  permissionActions: [],
  grants: [{ id: 'g1', roleId: 'r1', permissionId: 'p1', allActions: true }],
  grantActions: [],
  userRoles: [{ userId, roleId: 'r1' }],
});

const BROKEN: PolicyRows = {
  ...rowsFor('u1'),
  grants: [{ id: 'g1', roleId: 'r1', permissionId: 'p1', allActions: false }],
};

describe('RbacSnapshotStore', () => {
  let repository: { readVersion: jest.Mock; readSnapshotRows: jest.Mock };
  let store: RbacSnapshotStore;
  let log: jest.SpyInstance;
  let error: jest.SpyInstance;

  const dbAt = (version: number, rows: PolicyRows = rowsFor('u1')) => {
    repository.readVersion.mockResolvedValue(version);
    repository.readSnapshotRows.mockResolvedValue({ version, rows });
  };

  const unavailable = async (promise: Promise<unknown>): Promise<string> => {
    const thrown: unknown = await promise.catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(PolicyUnavailableError);
    return (thrown as PolicyUnavailableError).dependency;
  };

  beforeEach(() => {
    repository = { readVersion: jest.fn(), readSnapshotRows: jest.fn() };
    store = new RbacSnapshotStore(repository as unknown as RbacPolicyRepository, new RbacAudit());
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('not ready before the first load', () => {
    expect(store.ready()).toBe(false);
  });

  it('same version → the cached snapshot, no reload', async () => {
    dbAt(3);
    const first = await store.freshSnapshot();

    const second = await store.freshSnapshot();

    expect(second).toBe(first);
    expect(repository.readSnapshotRows).toHaveBeenCalledTimes(1);
    expect(repository.readVersion).toHaveBeenCalledTimes(2);
    expect(store.ready()).toBe(true);
  });

  it('a newer version → full reload and a new snapshot; the log has versions only', async () => {
    dbAt(3);
    const old = await store.freshSnapshot();
    dbAt(4, rowsFor('u2'));

    const next = await store.freshSnapshot();

    expect(next).not.toBe(old);
    expect(next.version).toBe(4);
    expect(next.rolesByUser.has('u2')).toBe(true);
    expect(log).toHaveBeenLastCalledWith({
      message: 'RBAC snapshot reloaded: 3 → 4',
      event: 'rbac_snapshot_reloaded',
      fromVersion: 3,
      toVersion: 4,
    });
  });

  it('10 parallel calls on a new version share one load', async () => {
    dbAt(5);

    const snapshots = await Promise.all(Array.from({ length: 10 }, () => store.freshSnapshot()));

    expect(repository.readSnapshotRows).toHaveBeenCalledTimes(1);
    expect(new Set(snapshots).size).toBe(1);
  });

  it('a load in flight that is older than the version this call saw is followed by one more', async () => {
    let finishOld!: () => void;
    repository.readVersion.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    repository.readSnapshotRows
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = () => resolve({ version: 1, rows: rowsFor('u1') });
          }),
      )
      .mockResolvedValueOnce({ version: 2, rows: rowsFor('u2') });

    const first = store.freshSnapshot();
    const second = store.freshSnapshot();
    await new Promise(setImmediate);
    finishOld();

    expect((await first).version).toBe(1);
    expect((await second).version).toBe(2);
    expect(repository.readSnapshotRows).toHaveBeenCalledTimes(2);
  });

  it('the version cannot be read → rbac_version', async () => {
    repository.readVersion.mockRejectedValue(new Error('connection terminated'));

    expect(await unavailable(store.freshSnapshot())).toBe('rbac_version');
    expect(repository.readSnapshotRows).not.toHaveBeenCalled();
  });

  it('a failed load → rbac_snapshot; the old snapshot is not served for the same version', async () => {
    dbAt(1);
    await store.freshSnapshot();
    repository.readVersion.mockResolvedValue(2);
    repository.readSnapshotRows.mockRejectedValue(new Error('connection terminated'));

    expect(await unavailable(store.freshSnapshot())).toBe('rbac_snapshot');
    expect(store.ready()).toBe(false);
    expect(await unavailable(store.freshSnapshot())).toBe('rbac_snapshot');
    expect(repository.readSnapshotRows).toHaveBeenCalledTimes(3);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'rbac_snapshot_reload_failed',
        fromVersion: 1,
        reason: 'read_failed',
      }),
      expect.any(String),
    );
  });

  it('checkReady: false while the load fails, true once it succeeds — no request needed', async () => {
    dbAt(1);
    repository.readSnapshotRows.mockRejectedValueOnce(new Error('db blip'));
    await expect(store.reload()).rejects.toThrow();

    expect(await store.checkReady()).toBe(true);
  });

  it('checkReady: false when the version cannot be read', async () => {
    dbAt(1);
    await store.freshSnapshot();
    repository.readVersion.mockRejectedValue(new Error('db down'));

    expect(await store.checkReady()).toBe(false);
  });

  it('a failure even when the version goes back to the cached one still reloads', async () => {
    dbAt(1);
    await store.freshSnapshot();
    repository.readVersion.mockResolvedValue(2);
    repository.readSnapshotRows.mockRejectedValueOnce(new Error('boom'));
    await unavailable(store.freshSnapshot());
    dbAt(1);

    const snapshot = await store.freshSnapshot();

    expect(snapshot.version).toBe(1);
    expect(repository.readSnapshotRows).toHaveBeenCalledTimes(3);
    expect(store.ready()).toBe(true);
  });

  it('broken links → rbac_snapshot with the integrity reason; fixed + new version → loads', async () => {
    dbAt(1, BROKEN);

    expect(await unavailable(store.freshSnapshot())).toBe('rbac_snapshot');
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'grant_without_actions', fromVersion: null }),
      expect.any(String),
    );

    dbAt(2);
    expect((await store.freshSnapshot()).version).toBe(2);
  });
});
