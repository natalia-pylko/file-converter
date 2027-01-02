import { readdir, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { SchedulerRegistry } from '@nestjs/schedule';

import { PhotoStorage } from '@/modules/users/common/photo-storage';
import { PHOTO_STORAGE_MARKER } from '@/modules/users/common/photo-storage.constants';
import { PhotoStorageUnavailableError } from '@/modules/users/common/photo-storage.types';
import { StorageCleanupWorker } from '@/modules/users/photo/cleanup/storage-cleanup.worker';

import { truncateTables } from '../../../support/db-utils';
import { grant } from '../../rbac/rbac-test-kit';
import { resetWorld, signIn, startViewApp, ViewApp } from '../users-kit';
import { cleanupJobs, filePart, jpeg, photoKeyOf, putPhoto } from './photo-kit';

const EDITOR = 'scn-editor';

// Timers are off in e2e (STORAGE_CLEANUP_ENABLED=false): each test runs the worker with its own clock.
describe('storage cleanup worker (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let worker: StorageCleanupWorker;

  const stored = async () => (await readdir(world.photos.dir)).sort();
  const minutesLater = (minutes: number) => new Date(Date.now() + minutes * 60_000);

  /** A user with a replaced photo: one current object and one queued for cleanup. */
  const replacedPhoto = async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    await putPhoto(app, self.id, [filePart(await jpeg())], self);
    const old = (await photoKeyOf(app, self.id)) as string;
    await putPhoto(app, self.id, [filePart(await jpeg())], self);
    return { old, current: (await photoKeyOf(app, self.id)) as string };
  };

  beforeEach(async () => {
    world = await startViewApp();
    app = world.app;
    worker = app.get(StorageCleanupWorker);
    await resetWorld(app);
    await truncateTables(app, 'storage_cleanup_jobs');
    await grant(app, EDITOR, 'users', ['read', 'update']);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  it('no timer runs when disabled', () => {
    expect(app.get(SchedulerRegistry).getIntervals()).toEqual([]);
  });

  it('removes the replaced object and marks the job succeeded', async () => {
    const { old, current } = await replacedPhoto();

    await expect(worker.runDue(minutesLater(0))).resolves.toBe(1);

    expect(await stored()).toEqual([PHOTO_STORAGE_MARKER, current]);
    expect(await cleanupJobs(app)).toEqual([
      { object_key: old, reason: 'photo_replaced', status: 'succeeded' },
    ]);
  });

  it('an object already gone is a success too', async () => {
    const { old } = await replacedPhoto();
    await unlink(join(world.photos.dir, old));

    await worker.runDue(minutesLater(0));

    expect((await cleanupJobs(app))[0].status).toBe('succeeded');
  });

  it('retries a minute apart and gives up after the 5th failure', async () => {
    const { old } = await replacedPhoto();
    jest
      .spyOn(app.get(PhotoStorage), 'delete')
      .mockRejectedValue(new PhotoStorageUnavailableError('EIO'));

    // Too early for the retry: the job is not taken again.
    await worker.runDue(minutesLater(0));
    await expect(worker.runDue(minutesLater(0.5))).resolves.toBe(0);
    for (let minute = 1; minute <= 4; minute += 1) {
      await expect(worker.runDue(minutesLater(minute + 0.1))).resolves.toBe(1);
    }

    expect(await cleanupJobs(app)).toEqual([
      { object_key: old, reason: 'photo_replaced', status: 'failed' },
    ]);
    await expect(worker.runDue(minutesLater(10))).resolves.toBe(0);
    expect(await stored()).toContain(old);
  });

  it('orphans: only unreferenced objects older than an hour go; the profile photo stays', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    await putPhoto(app, self.id, [filePart(await jpeg())], self);
    const current = (await photoKeyOf(app, self.id)) as string;
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);
    for (const key of ['orphanold', 'orphannew']) {
      await writeFile(join(world.photos.dir, key), 'x');
    }
    for (const key of ['orphanold', current, PHOTO_STORAGE_MARKER]) {
      await utimes(join(world.photos.dir, key), twoHoursAgo, twoHoursAgo);
    }

    await expect(worker.reconcileOrphans()).resolves.toBe(1);
    await worker.runDue(minutesLater(0));

    expect(await stored()).toEqual([PHOTO_STORAGE_MARKER, current, 'orphannew'].sort());
    expect(await cleanupJobs(app)).toEqual([
      { object_key: 'orphanold', reason: 'orphan_upload', status: 'succeeded' },
    ]);
  });
});
