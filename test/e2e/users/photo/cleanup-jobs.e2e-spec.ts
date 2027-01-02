import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { CleanupJobReason } from '@/modules/users/photo/cleanup/cleanup-job-reason.enum';
import { CleanupJobStatus } from '@/modules/users/photo/cleanup/cleanup-job-status.enum';
import { StorageCleanupJob } from '@/modules/users/photo/cleanup/storage-cleanup-job.entity';
import { StorageCleanupJobsRepository } from '@/modules/users/photo/cleanup/storage-cleanup-jobs.repository';

import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';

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

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DataSource);
    jobs = new StorageCleanupJobsRepository(db.getRepository(StorageCleanupJob));
  });

  beforeEach(() => truncateTables(app, 'storage_cleanup_jobs', 'users'));

  afterAll(() => app.close());

  describe('enqueue', () => {
    it('creates a queued job due at the given time, with no attempts', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, NOW);

      expect(await row('k1')).toMatchObject({
        reason: CleanupJobReason.PhotoReplaced,
        status: CleanupJobStatus.Queued,
        attempts: 0,
        nextAttemptAt: NOW,
      });
    });

    it('the same key twice keeps one row and its first reason', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, NOW);
      await jobs.enqueue('k1', CleanupJobReason.PhotoCleared, NOW);

      await expect(db.getRepository(StorageCleanupJob).countBy({ objectKey: 'k1' })).resolves.toBe(
        1,
      );
      expect((await row('k1')).reason).toBe(CleanupJobReason.PhotoReplaced);
    });

    it('queues a succeeded job of the same key again, from scratch', async () => {
      await jobs.enqueue('k1', CleanupJobReason.OrphanUpload, NOW);
      await setJob('k1', { status: CleanupJobStatus.Succeeded, attempts: 3 });

      await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, RETRY_AT);

      expect(await row('k1')).toMatchObject({
        status: CleanupJobStatus.Queued,
        reason: CleanupJobReason.PhotoReplaced,
        attempts: 0,
        nextAttemptAt: RETRY_AT,
      });
    });

    it('leaves a failed job as it is', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoCleared, NOW);
      await setJob('k1', { status: CleanupJobStatus.Failed });

      await jobs.enqueue('k1', CleanupJobReason.PhotoReplaced, NOW);

      expect((await row('k1')).status).toBe(CleanupJobStatus.Failed);
    });

    it('rejects negative attempts (CHECK)', async () => {
      await jobs.enqueue('k1', CleanupJobReason.PhotoCleared, NOW);

      await expect(setJob('k1', { attempts: -1 })).rejects.toThrow(
        /ck_storage_cleanup_jobs_attempts/,
      );
    });
  });

  describe('claimDue', () => {
    beforeEach(async () => {
      for (const key of ['due', 'later', 'done', 'failed']) {
        await jobs.enqueue(key, CleanupJobReason.PhotoReplaced, NOW);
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
        await jobs.enqueue(`p${i}`, CleanupJobReason.OrphanUpload, NOW);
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
      await jobs.enqueue('live', CleanupJobReason.OrphanUpload, NOW);
    });

    it('is never claimed', async () => {
      await expect(jobs.claimDue(NOW, 10, RETRY_AT)).resolves.toEqual([]);
      expect((await row('live')).attempts).toBe(0);
    });

    it('closeReferenced finishes its job without deleting anything', async () => {
      await jobs.enqueue('lost', CleanupJobReason.OrphanUpload, NOW);

      await expect(jobs.closeReferenced()).resolves.toBe(1);

      expect((await row('live')).status).toBe(CleanupJobStatus.Succeeded);
      expect((await row('lost')).status).toBe(CleanupJobStatus.Queued);
    });
  });

  it('markSucceeded and markFailed set the final status', async () => {
    await jobs.enqueue('a', CleanupJobReason.PhotoCleared, NOW);
    await jobs.enqueue('b', CleanupJobReason.PhotoCleared, NOW);
    const [a, b] = [await row('a'), await row('b')];

    await jobs.markSucceeded(a.id);
    await jobs.markFailed(b.id);

    expect((await row('a')).status).toBe(CleanupJobStatus.Succeeded);
    expect((await row('b')).status).toBe(CleanupJobStatus.Failed);
  });

  describe('enqueueOrphans', () => {
    it('skips keys a profile points to and keys already queued', async () => {
      await db.query(
        `INSERT INTO users (email, password_hash, photo_key) VALUES ('u@x.co', 'x', 'live')`,
      );
      await jobs.enqueue('queued', CleanupJobReason.PhotoReplaced, NOW);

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
