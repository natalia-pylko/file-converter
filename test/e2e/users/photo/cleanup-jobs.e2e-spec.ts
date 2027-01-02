import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { CleanupJobReason } from '@/modules/users/photo/cleanup/cleanup-job-reason.enum';
import { CleanupJobStatus } from '@/modules/users/photo/cleanup/cleanup-job-status.enum';
import { StorageCleanupJob } from '@/modules/users/photo/cleanup/storage-cleanup-job.entity';
import { StorageCleanupJobsRepository } from '@/modules/users/photo/cleanup/storage-cleanup-jobs.repository';

import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';
import { grant } from '../../rbac/rbac-test-kit';
import { insertTarget, resetWorld, signIn, startViewApp, ViewApp } from '../users-kit';
import { cleanupJobOwners, filePart, jpeg, photoKeyOf, putPhoto } from './photo-kit';

describe('storage_cleanup_jobs (e2e)', () => {
  let app: NestFastifyApplication;
  let db: DataSource;
  let jobs: StorageCleanupJobsRepository;

  const NOW = new Date('2026-06-01T12:00:00Z');
  const RETRY_AT = new Date('2026-06-01T12:01:00Z');

  const row = async (objectKey: string) =>
    db.getRepository(StorageCleanupJob).findOneByOrFail({ objectKey });
  const setJob = (objectKey: string, columns: Partial<StorageCleanupJob>) =>
    db.getRepository(StorageCleanupJob).update({ objectKey }, columns);

  const lockWaiters = async () => {
    const [{ count }] = await db.query<{ count: string }[]>(
      `SELECT count(*) AS count FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    return Number(count);
  };
  const until = async (done: () => Promise<boolean>) => {
    for (let i = 0; i < 500; i += 1) {
      if (await done()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('never happened');
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DataSource);
    jobs = new StorageCleanupJobsRepository(db.getRepository(StorageCleanupJob));
  });

  beforeEach(() => truncateTables(app, 'storage_cleanup_jobs', 'users'));

  afterAll(() => app.close());

  describe('enqueue', () => {
    it('creates a queued job due at the given time, with no attempts', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, NOW, null);

      expect(await row('k1')).toMatchObject({
        reason: CleanupJobReason.PhotoReplaced,
        status: CleanupJobStatus.Queued,
        attempts: 0,
        nextAttemptAt: NOW,
      });
    });

    it('the same key twice keeps one row and its first reason', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, NOW, null);
      await jobs.enqueue('k1', CleanupJobReason.PhotoCleared, NOW, null);

      await expect(db.getRepository(StorageCleanupJob).countBy({ objectKey: 'k1' })).resolves.toBe(
        1,
      );
      expect((await row('k1')).reason).toBe(CleanupJobReason.PhotoReplaced);
    });

    it('queues a succeeded job of the same key again, from scratch', async () => {
      await jobs.enqueue('k1', CleanupJobReason.OrphanUpload, NOW, null);
      await setJob('k1', { status: CleanupJobStatus.Succeeded, attempts: 3 });

      await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, RETRY_AT, null);

      expect(await row('k1')).toMatchObject({
        status: CleanupJobStatus.Queued,
        reason: CleanupJobReason.PhotoReplaced,
        attempts: 0,
        nextAttemptAt: RETRY_AT,
      });
    });

    it('leaves a failed job as it is', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoCleared, NOW, null);
      await setJob('k1', { status: CleanupJobStatus.Failed });

      await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, NOW, null);

      expect((await row('k1')).status).toBe(CleanupJobStatus.Failed);
    });

    it('rejects negative attempts (CHECK)', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoCleared, NOW, null);

      await expect(setJob('k1', { attempts: -1 })).rejects.toThrow(
        /ck_storage_cleanup_jobs_attempts/,
      );
    });
  });

  describe('owner of a job', () => {
    let ownerId: string;
    let otherId: string;

    beforeEach(async () => {
      ownerId = await insertTarget(app, 'owner@x.co');
      otherId = await insertTarget(app, 'other@x.co');
    });

    it('enqueue writes the owner', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, NOW, ownerId);

      expect((await row('k1')).userId).toBe(ownerId);
    });

    it.each([CleanupJobStatus.Queued, CleanupJobStatus.Failed])(
      'adds the owner to a %s orphan job and changes nothing else',
      async (status) => {
        await jobs.enqueueOrphans(['k1'], NOW);
        await setJob('k1', { status, attempts: 3 });
        const before = await row('k1');

        await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, RETRY_AT, ownerId);

        expect(await row('k1')).toEqual({ ...before, userId: ownerId });
      },
    );

    it('a null owner never erases a known one, also when the job is queued again', async () => {
      await jobs.enqueue('queued', CleanupJobReason.PhotoReplaced, NOW, ownerId);
      await jobs.enqueue('done', CleanupJobReason.PhotoReplaced, NOW, ownerId);
      await setJob('done', { status: CleanupJobStatus.Succeeded });

      await jobs.enqueue('queued', CleanupJobReason.PhotoCleared, NOW, null);
      await jobs.enqueue('done', CleanupJobReason.PhotoCleared, NOW, null);

      expect((await row('queued')).userId).toBe(ownerId);
      expect(await row('done')).toMatchObject({ status: CleanupJobStatus.Queued, userId: ownerId });
    });

    it('an orphan job has no owner', async () => {
      await jobs.enqueueOrphans(['lost'], NOW);

      expect((await row('lost')).userId).toBeNull();
    });

    it('findUnfinishedByUserId returns only the queued and failed jobs of that user', async () => {
      for (const key of ['queued', 'failed', 'done']) {
        await jobs.enqueue(key, CleanupJobReason.PhotoReplaced, NOW, ownerId);
      }
      await setJob('failed', { status: CleanupJobStatus.Failed });
      await setJob('done', { status: CleanupJobStatus.Succeeded });
      await jobs.enqueue('other', CleanupJobReason.PhotoReplaced, NOW, otherId);
      await jobs.enqueue('ownerless', CleanupJobReason.PhotoReplaced, NOW, null);

      const found = await jobs.findUnfinishedByUserId(ownerId);

      expect(found).toHaveLength(2);
      expect(found).toEqual(
        expect.arrayContaining([
          { id: (await row('queued')).id, objectKey: 'queued' },
          { id: (await row('failed')).id, objectKey: 'failed' },
        ]),
      );
    });

    it('a removed user row leaves the job without an owner (ON DELETE SET NULL)', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoCleared, NOW, ownerId);

      await db.query('DELETE FROM users WHERE id = $1', [ownerId]);

      expect((await row('k1')).userId).toBeNull();
    });
  });

  describe('claimDue', () => {
    beforeEach(async () => {
      for (const key of ['due', 'later', 'done', 'failed']) {
        await jobs.enqueue(key, CleanupJobReason.PhotoReplaced, NOW, null);
        await setJob(key, { nextAttemptAt: new Date('2026-06-01T11:59:00Z') });
      }
      await setJob('later', { nextAttemptAt: new Date('2026-06-01T12:00:01Z') });
      await setJob('done', { status: CleanupJobStatus.Succeeded });
      await setJob('failed', { status: CleanupJobStatus.Failed });
    });

    it('takes only queued jobs that are due, counts the attempt and moves the next one', async () => {
      const claimed = await jobs.claimDue(NOW, 10, RETRY_AT);

      expect(claimed).toHaveLength(1);
      expect(claimed[0]).toMatchObject({
        objectKey: 'due',
        reason: CleanupJobReason.PhotoReplaced,
        attempts: 1,
      });
      expect(await row('due')).toMatchObject({ attempts: 1, nextAttemptAt: RETRY_AT });
      expect((await row('later')).attempts).toBe(0);
    });

    it('a claimed job is not due again until the retry time', async () => {
      await jobs.claimDue(NOW, 10, RETRY_AT);

      await expect(jobs.claimDue(NOW, 10, RETRY_AT)).resolves.toEqual([]);
    });

    it('respects the batch limit', async () => {
      await setJob('later', { nextAttemptAt: NOW });

      await expect(jobs.claimDue(NOW, 1, RETRY_AT)).resolves.toHaveLength(1);
    });

    it('two parallel claims never return the same job', async () => {
      for (let i = 0; i < 10; i += 1) {
        await jobs.enqueue(`p${i}`, CleanupJobReason.OrphanUpload, NOW, null);
        await setJob(`p${i}`, { nextAttemptAt: NOW });
      }

      const [a, b] = await Promise.all([
        jobs.claimDue(NOW, 6, RETRY_AT),
        jobs.claimDue(NOW, 6, RETRY_AT),
      ]);

      const ids = [...a, ...b].map((job) => job.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toHaveLength(11);
    });
  });

  describe('a key a profile points to', () => {
    beforeEach(async () => {
      await db.query(
        `INSERT INTO users (email, password_hash, photo_key) VALUES ('u@x.co', 'x', 'live')`,
      );
      await jobs.enqueue('live', CleanupJobReason.OrphanUpload, NOW, null);
    });

    it('is never claimed', async () => {
      await expect(jobs.claimDue(NOW, 10, RETRY_AT)).resolves.toEqual([]);
      expect((await row('live')).attempts).toBe(0);
    });

    it('closeReferenced finishes its job without deleting anything', async () => {
      await jobs.enqueue('lost', CleanupJobReason.OrphanUpload, NOW, null);

      await expect(jobs.closeReferenced()).resolves.toBe(1);

      expect((await row('live')).status).toBe(CleanupJobStatus.Succeeded);
      expect((await row('lost')).status).toBe(CleanupJobStatus.Queued);
    });

    it('closeReferenced leaves a job that a running photo replacement is queuing again', async () => {
      const replacement = db.createQueryRunner();
      await replacement.connect();
      await replacement.startTransaction();
      let closing: Promise<number>;
      try {
        // The writes of a replacement, not committed yet: the old snapshot still shows 'live'.
        await replacement.query(`UPDATE users SET photo_key = 'next' WHERE photo_key = 'live'`);
        await replacement.query(
          `UPDATE storage_cleanup_jobs SET reason = 'photo_replaced' WHERE object_key = 'live'`,
        );
        let settled = false;
        closing = jobs.closeReferenced().finally(() => (settled = true));
        // Either it is done already, or it waits for the replacement.
        await until(async () => settled || (await lockWaiters()) > 0);
        await replacement.commitTransaction();
      } finally {
        // A failed wait must not leave the row locks behind.
        if (replacement.isTransactionActive) await replacement.rollbackTransaction();
        await replacement.release();
      }

      await expect(closing).resolves.toBe(0);
      expect((await row('live')).status).toBe(CleanupJobStatus.Queued);
    });
  });

  it('markSucceeded and markFailed set the final status', async () => {
    await jobs.enqueue('a', CleanupJobReason.PhotoCleared, NOW, null);
    await jobs.enqueue('b', CleanupJobReason.PhotoCleared, NOW, null);
    const [a, b] = [await row('a'), await row('b')];

    await jobs.markSucceeded(a.id);
    await jobs.markFailed(b.id);

    expect((await row('a')).status).toBe(CleanupJobStatus.Succeeded);
    expect((await row('b')).status).toBe(CleanupJobStatus.Failed);
  });

  it('markFailed leaves a job that is already succeeded', async () => {
    await jobs.enqueue('a', CleanupJobReason.PhotoCleared, NOW, null);
    const { id } = await row('a');
    await jobs.markSucceeded(id);

    await jobs.markFailed(id);

    expect((await row('a')).status).toBe(CleanupJobStatus.Succeeded);
  });

  describe('enqueueOrphans', () => {
    it('skips keys a profile points to and keys already queued', async () => {
      await db.query(
        `INSERT INTO users (email, password_hash, photo_key) VALUES ('u@x.co', 'x', 'live')`,
      );
      await jobs.enqueue('queued', CleanupJobReason.PhotoReplaced, NOW, null);

      const added = await jobs.enqueueOrphans(['live', 'queued', 'lost1', 'lost2'], NOW);

      expect(added).toBe(2);
      expect((await row('lost1')).reason).toBe(CleanupJobReason.OrphanUpload);
      expect((await row('queued')).reason).toBe(CleanupJobReason.PhotoReplaced);
      await expect(
        db.getRepository(StorageCleanupJob).countBy({ objectKey: 'live' }),
      ).resolves.toBe(0);
    });

    it('an empty list does nothing', async () => {
      await expect(jobs.enqueueOrphans([], NOW)).resolves.toBe(0);
    });
  });
});

describe('the owner of a queued photo (e2e)', () => {
  const ADMIN = 'scn-user-admin';
  let world: ViewApp;

  beforeEach(async () => {
    world = await startViewApp();
    await resetWorld(world.app);
    await truncateTables(world.app, 'storage_cleanup_jobs');
    await grant(world.app, ADMIN, 'users', ['read', 'update', 'update_any']);
  });

  afterEach(async () => {
    await world?.app.close();
    await world?.photos.cleanup();
  });

  it('replace and clear by an admin record the target user, not the actor', async () => {
    const { app } = world;
    const admin = await signIn(app, 'admin@example.com', [ADMIN]);
    const targetId = await insertTarget(app, 'target@example.com');
    const put = async () => putPhoto(app, targetId, [filePart(await jpeg())], admin);
    await put();
    const first = await photoKeyOf(app, targetId);

    await put();
    const second = await photoKeyOf(app, targetId);
    const cleared = await app.inject({
      method: 'DELETE',
      url: `/users/${targetId}/photo`,
      cookies: admin.cookies,
    });

    expect(cleared.statusCode).toBe(204);
    expect(await cleanupJobOwners(app)).toEqual([
      { object_key: first, reason: 'photo_replaced', user_id: targetId },
      { object_key: second, reason: 'photo_cleared', user_id: targetId },
    ]);
  });
});
