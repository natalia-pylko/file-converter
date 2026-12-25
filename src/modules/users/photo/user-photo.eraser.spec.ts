import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';

import { UserDataErasers } from '@/core/erasure/user-data-erasers';

import { LocalPhotoStorage } from '../common/local-photo-storage';
import type { PhotoStorage } from '../common/photo-storage';
import { PhotoStorageUnavailableError } from '../common/photo-storage.types';
import type { UsersSettings } from '../common/users-settings';
import { UserStatus } from '../user-status.enum';
import type { UsersService } from '../users.service';
import type { StorageCleanupJobsRepository } from './cleanup/storage-cleanup-jobs.repository';
import { UserPhotoEraser } from './user-photo.eraser';

const USER = 'user-1';

describe('UserPhotoEraser', () => {
  /** An in-memory world: the tests look at what is left in it. */
  let user: { status: UserStatus; photoKey: string | null } | null;
  let files: Set<string>;
  let unfinished: Map<string, string>;
  let broken: Map<string, Error>;
  let erasers: UserDataErasers;
  let eraser: UserPhotoEraser;

  beforeEach(() => {
    user = { status: UserStatus.Deleting, photoKey: 'current' };
    files = new Set(['current', 'queued', 'failed', 'foreign']);
    unfinished = new Map([
      ['job-queued', 'queued'],
      ['job-failed', 'failed'],
    ]);
    broken = new Map();
    erasers = new UserDataErasers();

    const users = {
      findPhotoRefById: () => Promise.resolve(user && { id: USER, ...user }),
      setPhotoKey: (_id: string, photoKey: string | null) => {
        user!.photoKey = photoKey;
        return Promise.resolve();
      },
    };
    const storage = {
      delete: (key: string) => {
        const failure = broken.get(key);
        if (failure) return Promise.reject(failure);
        return Promise.resolve(files.delete(key) ? 'deleted' : 'not_found');
      },
    };
    const jobs = {
      findUnfinishedByUserId: () =>
        Promise.resolve([...unfinished].map(([id, objectKey]) => ({ id, objectKey }))),
      markSucceeded: (id: string) => {
        unfinished.delete(id);
        return Promise.resolve();
      },
    };
    eraser = new UserPhotoEraser(
      erasers,
      users as unknown as UsersService,
      storage as unknown as PhotoStorage,
      jobs as unknown as StorageCleanupJobsRepository,
    );
  });

  const erase = () => eraser.eraseUserData(USER, 'deletion-job');

  it('registers itself and covers the cleanup queue', () => {
    eraser.onModuleInit();

    expect(erasers.all()).toEqual([eraser]);
    expect([...erasers.coveredTables()]).toEqual(['storage_cleanup_jobs']);
  });

  it('removes the current photo and the queued and failed objects, nothing else', async () => {
    await expect(erase()).resolves.toEqual({ status: 'succeeded' });

    expect([...files]).toEqual(['foreign']);
    expect(user?.photoKey).toBeNull();
    expect(unfinished.size).toBe(0);
  });

  it('succeeds again on a repeat', async () => {
    await erase();

    await expect(erase()).resolves.toEqual({ status: 'succeeded' });
    expect([...files]).toEqual(['foreign']);
  });

  it('treats a missing file as success', async () => {
    files = new Set();

    await expect(erase()).resolves.toEqual({ status: 'succeeded' });
    expect(user?.photoKey).toBeNull();
    expect(unfinished.size).toBe(0);
  });

  it('keeps the link while the current object is still there', async () => {
    broken.set('current', new PhotoStorageUnavailableError('EACCES'));

    await expect(erase()).resolves.toEqual({
      status: 'retryable_failure',
      code: 'photo_storage_unavailable',
    });
    expect(user?.photoKey).toBe('current');
    expect([...files]).toEqual(['current', 'foreign']);
    expect(unfinished.size).toBe(0);
  });

  it('one undeletable file does not block the others, a repeat finishes it', async () => {
    broken.set('queued', new PhotoStorageUnavailableError('EIO'));

    await expect(erase()).resolves.toMatchObject({ status: 'retryable_failure' });
    expect(user?.photoKey).toBeNull();
    expect([...unfinished.values()]).toEqual(['queued']);
    expect([...files]).toEqual(['queued', 'foreign']);

    broken.clear();
    await expect(erase()).resolves.toEqual({ status: 'succeeded' });
    expect([...files]).toEqual(['foreign']);
    expect(unfinished.size).toBe(0);
  });

  it('does not turn an unexpected error into a result', async () => {
    broken.set('current', new TypeError('bug'));

    await expect(erase()).rejects.toThrow('bug');
    expect(user?.photoKey).toBe('current');
  });

  it('succeeds for an already deleted user and finishes what is still queued', async () => {
    user = { status: UserStatus.Deleted, photoKey: null };
    files = new Set(['queued', 'failed', 'foreign']);

    await expect(erase()).resolves.toEqual({ status: 'succeeded' });
    expect([...files]).toEqual(['foreign']);
    expect(unfinished.size).toBe(0);
  });

  it.each([UserStatus.Pending, UserStatus.Active, UserStatus.Blocked])(
    'touches nothing of a %s user',
    async (status) => {
      user = { status, photoKey: 'current' };

      await expect(erase()).resolves.toEqual({
        status: 'permanent_failure',
        code: 'user_not_deleting',
      });
      expect(user.photoKey).toBe('current');
      expect(files.size).toBe(4);
      expect(unfinished.size).toBe(2);
    },
  );

  it.each([
    ['missing', false],
    ['empty, without the marker', true],
  ])('keeps the link when the photo folder is %s in production', async (_name, exists) => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const root = await mkdtemp(join(tmpdir(), 'photos-'));
    try {
      if (exists) await mkdir(join(root, 'not-mounted'));
      const storage = new LocalPhotoStorage({
        photoDir: join(root, 'not-mounted'),
        nodeEnv: 'production',
      } as UsersSettings);
      await storage.onModuleInit();
      const onDisk = new UserPhotoEraser(
        erasers,
        {
          findPhotoRefById: () => Promise.resolve(user && { id: USER, ...user }),
          setPhotoKey: (_id: string, photoKey: string | null) => {
            user!.photoKey = photoKey;
            return Promise.resolve();
          },
        } as unknown as UsersService,
        storage,
        {
          findUnfinishedByUserId: () => Promise.resolve([]),
        } as unknown as StorageCleanupJobsRepository,
      );

      await expect(onDisk.eraseUserData(USER, 'deletion-job')).resolves.toEqual({
        status: 'retryable_failure',
        code: 'photo_storage_unavailable',
      });
      expect(user?.photoKey).toBe('current');
    } finally {
      await rm(root, { recursive: true, force: true });
      jest.restoreAllMocks();
    }
  });

  it('touches nothing without a user row', async () => {
    user = null;

    await expect(erase()).resolves.toMatchObject({ status: 'permanent_failure' });
    expect(files.size).toBe(4);
    expect(unfinished.size).toBe(2);
  });
});
