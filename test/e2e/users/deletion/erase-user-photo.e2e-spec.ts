import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { PHOTO_STORAGE_MARKER } from '@/modules/users/common/photo-storage.constants';
import { CleanupJobReason } from '@/modules/users/photo/cleanup/cleanup-job-reason.enum';
import { StorageCleanupJobsRepository } from '@/modules/users/photo/cleanup/storage-cleanup-jobs.repository';
import { UserPhotoEraser } from '@/modules/users/photo/user-photo.eraser';

import { truncateTables } from '../../../support/db-utils';
import { query } from '../../auth/registration/registration-test-kit';
import { photoKeyOf } from '../photo/photo-kit';
import { insertTarget, resetWorld, startViewApp, ViewApp } from '../users-kit';
import { newKey } from './deletion-kit';

describe('Erasing the photos of a deleted user (e2e)', () => {
  let world: ViewApp;
  let eraser: UserPhotoEraser;
  let jobs: StorageCleanupJobsRepository;
  let targetId: string;
  let otherId: string;

  const NOW = new Date('2026-06-01T12:00:00Z');

  // The folder marker is not a photo.
  const files = async () =>
    (await readdir(world.photos.dir)).filter((name) => name !== PHOTO_STORAGE_MARKER).sort();
  const jobStatuses = () =>
    query<{ object_key: string; status: string }>(
      world.app,
      'SELECT object_key, status FROM storage_cleanup_jobs ORDER BY object_key',
    );

  beforeEach(async () => {
    world = await startViewApp();
    const { app } = world;
    await resetWorld(app);
    await truncateTables(app, 'storage_cleanup_jobs');
    eraser = app.get(UserPhotoEraser);
    jobs = app.get(StorageCleanupJobsRepository);

    targetId = await insertTarget(app, 'target@example.com', {
      status: 'deleting',
      photoKey: 'current',
    });
    otherId = await insertTarget(app, 'other@example.com', { photoKey: 'foreign' });
    for (const key of ['current', 'queued', 'failed', 'foreign', 'foreign-old']) {
      await writeFile(join(world.photos.dir, key), 'bytes');
    }
    await jobs.enqueue('queued', CleanupJobReason.PhotoReplaced, NOW, targetId);
    await jobs.enqueue('failed', CleanupJobReason.PhotoReplaced, NOW, targetId);
    await jobs.markFailed((await jobs.findUnfinishedByUserId(targetId))[1].id);
    await jobs.enqueue('foreign-old', CleanupJobReason.PhotoReplaced, NOW, otherId);
  });

  afterEach(async () => {
    await world?.app.close();
    await world?.photos.cleanup();
  });

  it('removes every object of the user and leaves the files of others', async () => {
    const result = await eraser.eraseUserData(targetId, newKey());

    expect(result).toEqual({ status: 'succeeded' });
    expect(await files()).toEqual(['foreign', 'foreign-old']);
    await expect(photoKeyOf(world.app, targetId)).resolves.toBeNull();
    await expect(photoKeyOf(world.app, otherId)).resolves.toBe('foreign');
    expect(await jobStatuses()).toEqual([
      { object_key: 'failed', status: 'succeeded' },
      { object_key: 'foreign-old', status: 'queued' },
      { object_key: 'queued', status: 'succeeded' },
    ]);
  });

  it('touches nothing of a user who is not being deleted', async () => {
    const result = await eraser.eraseUserData(otherId, newKey());

    expect(result).toEqual({ status: 'permanent_failure', code: 'user_not_deleting' });
    expect(await files()).toEqual(['current', 'failed', 'foreign', 'foreign-old', 'queued']);
    await expect(photoKeyOf(world.app, otherId)).resolves.toBe('foreign');
  });
});
