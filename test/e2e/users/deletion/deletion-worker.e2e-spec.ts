import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { SchedulerRegistry } from '@nestjs/schedule';
import { runInTransaction } from 'typeorm-transactional';

import type { UserDataEraser } from '@/core/erasure/erasure.types';
import { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import { PhotoStorage } from '@/modules/users/common/photo-storage';
import { PHOTO_STORAGE_MARKER } from '@/modules/users/common/photo-storage.constants';
import { PhotoStorageUnavailableError } from '@/modules/users/common/photo-storage.types';
import { DeletionJobsRepository } from '@/modules/users/deletion/job/deletion-jobs.repository';
import { UserDeletionService } from '@/modules/users/deletion/user-deletion.service';
import { DeletionWorker } from '@/modules/users/deletion/worker/deletion.worker';
import { UserPhotoEraser } from '@/modules/users/photo/user-photo.eraser';

import { truncateTables } from '../../../support/db-utils';
import { query } from '../../auth/registration/registration-test-kit';
import { grant } from '../../rbac/rbac-test-kit';
import { insertTarget, resetWorld, signIn, startViewApp, ViewApp } from '../users-kit';
import { newKey } from './deletion-kit';

// The timer is off in e2e (DELETION_WORKER_ENABLED=false): each test runs the worker with its own clock.
describe('deletion worker (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let worker: DeletionWorker;
  let jobs: DeletionJobsRepository;
  let userId: string;
  let jobId: string;

  const LEASE_MS = 300_000;
  const minutesLater = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  // The folder marker is not a photo.
  const files = async () =>
    (await readdir(world.photos.dir)).filter((name) => name !== PHOTO_STORAGE_MARKER);

  const userRow = async () =>
    (
      await query<Record<string, unknown>>(
        app,
        'SELECT email, password_hash, status, photo_key FROM users WHERE id = $1',
        [userId],
      )
    )[0];
  const jobRow = async () =>
    (
      await query<Record<string, unknown>>(app, 'SELECT * FROM deletion_jobs WHERE id = $1', [
        jobId,
      ])
    )[0];

  const accept = () => app.get(UserDeletionService).acceptByAdmin(userId, jobId);
  const claim = (now: Date) => jobs.claimNext(now, new Date(now.getTime() + LEASE_MS));
  const storageDown = () =>
    jest
      .spyOn(app.get(PhotoStorage), 'delete')
      .mockRejectedValue(new PhotoStorageUnavailableError('EIO'));

  beforeEach(async () => {
    for (const level of ['warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
    world = await startViewApp();
    app = world.app;
    await resetWorld(app);
    await truncateTables(app, 'storage_cleanup_jobs');
    worker = app.get(DeletionWorker);
    jobs = app.get(DeletionJobsRepository);
    userId = await insertTarget(app, 'target@example.com', { photoKey: 'current' });
    await writeFile(join(world.photos.dir, 'current'), 'bytes');
    jobId = newKey();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  it('no timer runs when disabled', () => {
    expect(app.get(SchedulerRegistry).getIntervals()).toEqual([]);
  });

  it('DELETE, then one run: the user is deleted and the files are gone', async () => {
    await grant(app, 'scn-delete-admin', 'users', ['delete', 'delete_any']);
    const admin = await signIn(app, 'admin@example.com', ['scn-delete-admin']);
    const res = await app.inject({
      method: 'DELETE',
      url: `/users/${userId}`,
      cookies: admin.cookies,
      headers: { 'idempotency-key': jobId },
    });
    expect(res.statusCode).toBe(202);
    const { tombstone_email: tombstone } = await jobRow();

    await expect(worker.runDue(minutesLater(0))).resolves.toBe(1);

    expect(await userRow()).toEqual({
      email: tombstone,
      password_hash: null,
      status: 'deleted',
      photo_key: null,
    });
    expect(await files()).toEqual([]);
    expect(await jobRow()).toMatchObject({
      status: 'succeeded',
      attempts: 1,
      lease_until: null,
      next_attempt_at: null,
    });
  });

  it('storage down: the user stays deleting, the job is not taken before its time', async () => {
    await accept();
    const storage = storageDown();

    await worker.runDue(minutesLater(0));

    expect(await userRow()).toMatchObject({ status: 'deleting', photo_key: 'current' });
    expect(await jobRow()).toMatchObject({
      status: 'queued',
      attempts: 1,
      lease_until: null,
      last_error_code: 'photo_storage_unavailable',
    });
    await expect(worker.runDue(minutesLater(0.5))).resolves.toBe(0);
    storage.mockRestore();
    await expect(worker.runDue(minutesLater(1.1))).resolves.toBe(1);
    expect(await userRow()).toMatchObject({ status: 'deleted' });
  });

  it('the lease lasts the configured 300 seconds', async () => {
    await accept();
    const eraser = app.get<UserDataEraser>(UserPhotoEraser);
    let leaseUntil: unknown;
    jest.spyOn(eraser, 'eraseUserData').mockImplementation(async () => {
      leaseUntil = (await jobRow()).lease_until;
      return { status: 'retryable_failure', code: 'probe' };
    });
    const now = minutesLater(0);

    await worker.runDue(now);

    // The claim time is `now` plus the few ms the run has taken.
    const leaseMs = (leaseUntil as Date).getTime() - now.getTime();
    expect(leaseMs).toBeGreaterThanOrEqual(LEASE_MS);
    expect(leaseMs).toBeLessThan(LEASE_MS + 5_000);
  });

  it('user data without an eraser: the job stays queued', async () => {
    await accept();
    jest
      .spyOn(app.get(UserDataCoverageCheck), 'tablesWithoutEraser')
      .mockReturnValue(['conversions']);

    await expect(worker.runDue(minutesLater(0))).resolves.toBe(0);

    expect(await jobRow()).toMatchObject({ status: 'queued', attempts: 0 });
    expect(await userRow()).toMatchObject({ status: 'deleting' });
  });

  it('two claims at once: the second skips the locked job instead of waiting', async () => {
    await accept();
    const otherId = await insertTarget(app, 'other@example.com');
    const otherJobId = newKey();
    await app.get(UserDeletionService).acceptByAdmin(otherId, otherJobId);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let claimedFirst: (value: unknown) => void = () => undefined;
    const firstClaim = new Promise((resolve) => (claimedFirst = resolve));
    // The first claim stays uncommitted, so its row lock is held while the second one runs.
    const first = runInTransaction(async () => {
      claimedFirst(await claim(minutesLater(0)));
      await gate;
    });
    try {
      await expect(firstClaim).resolves.toMatchObject({ id: jobId, attempts: 1 });

      await expect(claim(minutesLater(0))).resolves.toMatchObject({ id: otherJobId, attempts: 1 });
      // Both are taken: nothing is left, and nobody waits for the locked row.
      await expect(claim(minutesLater(0))).resolves.toBeNull();
    } finally {
      release();
      await first;
    }
    expect(await jobRow()).toMatchObject({ status: 'running', attempts: 1 });
  });

  it('an expired lease is taken again, a live one is not', async () => {
    await accept();
    const first = await claim(minutesLater(0));

    await expect(claim(minutesLater(4))).resolves.toBeNull();
    const second = await claim(minutesLater(6));

    expect(second).toMatchObject({ id: jobId, userId, attempts: 2 });
    expect(second?.leaseUntil.getTime()).toBeGreaterThan(first!.leaseUntil.getTime());
    expect((await jobRow()).lease_until).toEqual(second?.leaseUntil);
  });

  it('the old lease writes nothing over the new owner', async () => {
    await accept();
    const first = await claim(minutesLater(0));
    await claim(minutesLater(6));
    const before = await jobRow();

    await expect(
      jobs.scheduleRetry(jobId, first!.leaseUntil, 'late', minutesLater(1)),
    ).resolves.toBe(false);
    await expect(jobs.markFailed(jobId, first!.leaseUntil, 'late')).resolves.toBe(false);

    expect(await jobRow()).toEqual(before);
  });

  it('a late worker that fails after another one finished changes nothing', async () => {
    await accept();
    const eraser = app.get<UserDataEraser>(UserPhotoEraser);
    const real = eraser.eraseUserData.bind(eraser) as UserDataEraser['eraseUserData'];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let entered: () => void = () => undefined;
    const inside = new Promise<void>((resolve) => (entered = resolve));
    jest
      .spyOn(eraser, 'eraseUserData')
      .mockImplementationOnce(async () => {
        entered();
        await gate;
        return { status: 'retryable_failure', code: 'late' };
      })
      .mockImplementation(real);

    const slow = worker.runDue(minutesLater(0));
    let before: Record<string, unknown>;
    try {
      await inside;
      await expect(worker.runDue(minutesLater(6))).resolves.toBe(1);
      before = await jobRow();
    } finally {
      release();
      await slow;
    }

    expect(before).toMatchObject({ status: 'succeeded', attempts: 2 });
    expect(await jobRow()).toEqual(before);
  });

  it('a crash on the 5th attempt ends as failed, not as a 6th run', async () => {
    await accept();
    await query(
      app,
      `UPDATE deletion_jobs SET status = 'running', attempts = 5, lease_until = $2,
         next_attempt_at = NULL WHERE id = $1`,
      [jobId, minutesLater(1)],
    );

    await expect(worker.runDue(minutesLater(0))).resolves.toBe(0);
    expect(await jobRow()).toMatchObject({ status: 'running' });
    await expect(worker.runDue(minutesLater(2))).resolves.toBe(0);

    expect(await jobRow()).toMatchObject({
      status: 'failed',
      attempts: 5,
      lease_until: null,
      next_attempt_at: null,
      last_error_code: 'lease_expired',
    });
    expect(await userRow()).toMatchObject({ status: 'deleting' });
    expect(await files()).toEqual(['current']);
  });

  it('failed after 5 attempts; a repeated DELETE finishes it', async () => {
    await accept();
    const storage = storageDown();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(worker.runDue(minutesLater(attempt * 1.1))).resolves.toBe(1);
    }
    expect(await jobRow()).toMatchObject({ status: 'failed', attempts: 5 });
    await expect(worker.runDue(minutesLater(60))).resolves.toBe(0);
    storage.mockRestore();

    await expect(accept()).resolves.toEqual({ jobId, status: 'queued' });
    await expect(worker.runDue(minutesLater(0))).resolves.toBe(1);

    expect(await jobRow()).toMatchObject({ status: 'succeeded', attempts: 1 });
    expect(await userRow()).toMatchObject({ status: 'deleted' });
  });
});
