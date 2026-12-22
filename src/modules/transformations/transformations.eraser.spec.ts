import { UserDataErasers } from '@/core/erasure/user-data-erasers';
import { UserStatus } from '@/modules/users/user-status.enum';
import type { UsersService } from '@/modules/users/users.service';

import { TransformationsEraser } from './transformations.eraser';
import type { TransformationsRepository } from './transformations.repository';

describe('TransformationsEraser', () => {
  let status: UserStatus | null;
  /** user id → rows left */
  let rows: Map<string, number>;
  let erasers: UserDataErasers;
  let eraser: TransformationsEraser;

  beforeEach(() => {
    status = UserStatus.Deleting;
    rows = new Map([
      ['user-1', 2],
      ['other', 1],
    ]);
    erasers = new UserDataErasers();
    const users = { findStatusById: (id: string) => Promise.resolve(status && { id, status }) };
    const repository = {
      deleteByUserId: (id: string) => {
        const deleted = rows.get(id) ?? 0;
        rows.delete(id);
        return Promise.resolve(deleted);
      },
    };
    eraser = new TransformationsEraser(
      erasers,
      users as unknown as UsersService,
      repository as unknown as TransformationsRepository,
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
