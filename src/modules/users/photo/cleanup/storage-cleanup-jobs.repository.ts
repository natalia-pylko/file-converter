import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { CleanupJobReason } from './cleanup-job-reason.enum';
import { CleanupJobStatus } from './cleanup-job-status.enum';
import { StorageCleanupJob } from './storage-cleanup-job.entity';
import type { ClaimedCleanupJob } from './storage-cleanup.types';

interface ClaimedRow {
  id: string;
  object_key: string;
  reason: CleanupJobReason;
  attempts: number;
}

/** The only place that reads and writes `storage_cleanup_jobs`. */
@Injectable()
export class StorageCleanupJobsRepository {
  constructor(
    @InjectRepository(StorageCleanupJob)
    private readonly jobs: Repository<StorageCleanupJob>,
  ) {}

  /**
   * In the caller's transaction, next to the `photo_key` change. A queued or failed job of the same
   * key only gets the owner; a `succeeded` one (closed because a profile pointed to the key) is queued
   * again, or the object would never go. `now` is the app's clock, like in `claimDue`.
   */
  async enqueue(
    objectKey: string,
    reason: CleanupJobReason,
    now: Date,
    userId: string | null,
  ): Promise<void> {
    await this.jobs.query(
      `INSERT INTO storage_cleanup_jobs (object_key, reason, next_attempt_at) VALUES ($1, $2, $3)
       ON CONFLICT (object_key) DO UPDATE
         SET status = $4, reason = EXCLUDED.reason, attempts = 0,
             next_attempt_at = EXCLUDED.next_attempt_at, updated_at = now()
         WHERE storage_cleanup_jobs.status = $5`,
      [objectKey, reason, now, CleanupJobStatus.Queued, CleanupJobStatus.Succeeded],
    );
    // Separate from the upsert: an existing queued or failed (ownerless orphan) job gets the owner too.
    if (userId !== null) {
      await this.jobs.query('UPDATE storage_cleanup_jobs SET user_id = $2 WHERE object_key = $1', [
        objectKey,
        userId,
      ]);
    }
  }

  async findUnfinishedByUserId(userId: string): Promise<{ id: string; objectKey: string }[]> {
    return this.jobs.find({
      select: { id: true, objectKey: true },
      where: { userId, status: In([CleanupJobStatus.Queued, CleanupJobStatus.Failed]) },
    });
  }

  /**
   * Takes due jobs in one statement: counts the attempt and moves `next_attempt_at` by the retry
   * pause. SKIP LOCKED + the moved time: another instance neither waits nor takes the same job.
   */
  async claimDue(now: Date, limit: number, retryAt: Date): Promise<ClaimedCleanupJob[]> {
    const result = await this.jobs
      .createQueryBuilder()
      .update(StorageCleanupJob)
      .set({ attempts: () => 'attempts + 1', nextAttemptAt: retryAt })
      .where(
        // A key a profile points to is never deleted, whatever queued it (see `closeReferenced`).
        `id IN (SELECT j.id FROM storage_cleanup_jobs j
          WHERE j.status = :queued AND j.next_attempt_at <= :now
            AND NOT EXISTS (SELECT 1 FROM users u WHERE u.photo_key = j.object_key)
          ORDER BY j.next_attempt_at LIMIT :limit FOR UPDATE OF j SKIP LOCKED)`,
        { queued: CleanupJobStatus.Queued, now, limit },
      )
      // A string, not an array: TypeORM maps array items to entity properties and drops `object_key`.
      .returning('id, object_key, reason, attempts')
      .execute();
    return (result.raw as ClaimedRow[]).map((row) => ({
      id: row.id,
      objectKey: row.object_key,
      reason: row.reason,
      attempts: row.attempts,
    }));
  }

  /**
   * Queued jobs whose key a profile points to again: an orphan scan raced a slow upload. Nothing to
   * delete, so they are done; returns how many. Rows a running photo replacement holds are skipped:
   * the old snapshot would close the job of an object that must still go.
   */
  async closeReferenced(): Promise<number> {
    const result = await this.jobs
      .createQueryBuilder()
      .update(StorageCleanupJob)
      .set({ status: CleanupJobStatus.Succeeded })
      .where(
        `id IN (SELECT j.id FROM storage_cleanup_jobs j
          JOIN users u ON u.photo_key = j.object_key
          WHERE j.status = :queued
          -- The users row too: a replacement may commit between the snapshot and the lock.
          FOR UPDATE OF j SKIP LOCKED FOR SHARE OF u SKIP LOCKED)`,
        { queued: CleanupJobStatus.Queued },
      )
      .execute();
    return result.affected ?? 0;
  }

  async markSucceeded(id: string): Promise<void> {
    await this.jobs.update({ id }, { status: CleanupJobStatus.Succeeded });
  }

  /** Only a queued job: a worker that lost the race must not overwrite `succeeded` of the eraser. */
  async markFailed(id: string): Promise<void> {
    await this.jobs.update(
      { id, status: CleanupJobStatus.Queued },
      { status: CleanupJobStatus.Failed },
    );
  }

  /**
   * Keys no profile points to become `orphan_upload` jobs; returns how many were added. A key with a
   * `failed` job stays as it is: failed jobs wait for a person (course: 5 attempts, then `failed`).
   */
  async enqueueOrphans(keys: readonly string[], now: Date): Promise<number> {
    if (keys.length === 0) {
      return 0;
    }
    const rows: unknown = await this.jobs.query(
      `INSERT INTO storage_cleanup_jobs (object_key, reason, next_attempt_at)
       SELECT k, $2, $3 FROM unnest($1::varchar[]) AS k
       WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.photo_key = k)
       ON CONFLICT (object_key) DO NOTHING
       RETURNING id`,
      [keys, CleanupJobReason.OrphanUpload, now],
    );
    return Array.isArray(rows) ? rows.length : 0;
  }
}
