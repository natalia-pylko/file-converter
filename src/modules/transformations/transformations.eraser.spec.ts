import { UserDataErasers } from '@/core/erasure/user-data-erasers';
import { UserStatus } from '@/modules/users/user-status.enum';
import type { UsersService } from '@/modules/users/users.service';

import { StorageStatus } from './storage-status.enum';
import type { ResultStaging } from './storage/result-staging';
import type { ResultStorage } from './storage/result-storage';
import { ResultStorageUnavailableError } from './storage/result-storage-unavailable.error';
import type { ResultStorageAudit } from './storage/result-storage.audit';
import type { StoredRow } from './storage/result-storage.types';
import { TransformationsEraser } from './transformations.eraser';
import type { TransformationsRepository } from './transformations.repository';

describe('TransformationsEraser', () => {
  let status: UserStatus | null;
  /** user id → rows left */
  let rows: Map<string, number>;
  let erasers: UserDataErasers;
  let eraser: TransformationsEraser;

  const storage = { delete: jest.fn() };
  const audit = { deleted: jest.fn() };
  const staging = { remove: jest.fn() };

  beforeEach(() => {
    jest.resetAllMocks();
    storage.delete.mockResolvedValue('deleted');
    status = UserStatus.Deleting;
    rows = new Map([
      ['user-1', 2],
      ['other', 1],
    ]);
    erasers = new UserDataErasers();
    const users = { findStatusById: (id: string) => Promise.resolve(status && { id, status }) };
    const repository = {
      // Like the real one: a refusal of `beforeDelete` deletes nothing.
      eraseUser: async (id: string, beforeDelete: (found: StoredRow[]) => Promise<boolean>) => {
        const deleted = rows.get(id) ?? 0;
        const found = Array.from({ length: deleted }, (_, n) => ({
          id: `row-${n}`,
          userId: id,
          size: 5,
          key: `${id}-${n}`,
          storageStatus: n === 0 ? StorageStatus.Available : StorageStatus.Pending,
        }));
        if (!(await beforeDelete(found))) throw new ResultStorageUnavailableError('delete_failed');
        rows.delete(id);
        return deleted;
      },
    };
    eraser = new TransformationsEraser(
      erasers,
      users as unknown as UsersService,
      repository as unknown as TransformationsRepository,
      storage as unknown as ResultStorage,
      staging as unknown as ResultStaging,
      audit as unknown as ResultStorageAudit,
    );
  });

  it('registers itself for the table `transformations`', () => {
    eraser.onModuleInit();

    expect(erasers.all()).toEqual([eraser]);
    expect([...erasers.coveredTables()]).toEqual(['transformations']);
  });

  it.each([UserStatus.Deleting, UserStatus.Deleted])(
    'user is %s → only their rows are deleted; a repeat succeeds too',
    async (current) => {
      status = current;

      await expect(eraser.eraseUserData('user-1', 'job')).resolves.toEqual({ status: 'succeeded' });
      expect([...rows.keys()]).toEqual(['other']);
      await expect(eraser.eraseUserData('user-1', 'job')).resolves.toEqual({ status: 'succeeded' });
    },
  );

  it('deletes the stored files and logs each of them', async () => {
    await eraser.eraseUserData('user-1', 'job');

    expect(storage.delete.mock.calls).toEqual([['user-1-0'], ['user-1-1']]);
    expect(staging.remove.mock.calls).toEqual([['user-1-1']]);
    expect(audit.deleted.mock.calls).toMatchObject(
      ['row-0', 'row-1'].map((transformationId) => [
        { reason: 'user_deleted', userId: 'user-1', transformationId, size: 5, result: 'deleted' },
      ]),
    );
  });

  it('storage unavailable → retryable failure, nothing deleted', async () => {
    storage.delete.mockRejectedValue(new ResultStorageUnavailableError('EIO'));

    await expect(eraser.eraseUserData('user-1', 'job')).resolves.toEqual({
      status: 'retryable_failure',
      code: 'storage_unavailable',
    });
    expect(rows.size).toBe(2);
    expect(audit.deleted.mock.calls).toMatchObject([[{ result: 'retry' }], [{ result: 'retry' }]]);
  });

  it('a partial failure keeps the copy of a pending row whose object was deleted', async () => {
    storage.delete.mockRejectedValueOnce(new ResultStorageUnavailableError('EIO'));

    await expect(eraser.eraseUserData('user-1', 'job')).resolves.toMatchObject({
      status: 'retryable_failure',
    });

    expect(storage.delete).toHaveBeenCalledTimes(2);
    expect(staging.remove).not.toHaveBeenCalled();
  });

  it.each([UserStatus.Active, UserStatus.Blocked, UserStatus.Pending, null])(
    'user is %s → permanent failure, nothing deleted',
    async (current) => {
      status = current;

      await expect(eraser.eraseUserData('user-1', 'job')).resolves.toEqual({
        status: 'permanent_failure',
        code: 'user_not_deleting',
      });
      expect(rows.size).toBe(2);
    },
  );
});
