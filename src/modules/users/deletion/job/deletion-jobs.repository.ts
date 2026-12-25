import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';

import { WITH_ROW_LOCK } from '@/core/database/row-lock';

import type { ClaimedDeletionJob } from '../deletion.types';
import { MAX_ATTEMPTS } from '../worker/deletion-worker.constants';
import { DeletionJobStatus } from './deletion-job-status.enum';
import { DeletionJob } from './deletion-job.entity';

interface ClaimedRow {
  id: string;
  user_id: string;
  attempts: number;
  lease_until: Date;
}

/** The only place that reads and writes `deletion_jobs`. */
@Injectable()
export class DeletionJobsRepository {
  constructor(@InjectRepository(DeletionJob) private readonly jobs: Repository<DeletionJob>) {}

  findById(id: string): Promise<DeletionJob | null> {
    return this.jobs.findOneBy({ id });
  }

  findByUserId(userId: string): Promise<DeletionJob | null> {
    return this.jobs.findOneBy({ userId });
  }

  findByIdAndUserId(id: string, userId: string): Promise<DeletionJob | null> {
    return this.jobs.findOneBy({ id, userId });
  }

  findByUserIdWithLock(userId: string): Promise<DeletionJob | null> {
    return this.jobs.findOne({ where: { userId }, lock: WITH_ROW_LOCK });
  }

  findByIdWithLock(id: string): Promise<DeletionJob | null> {
    return this.jobs.findOne({ where: { id }, lock: WITH_ROW_LOCK });
  }

  /** One UPDATE: the CHECKs tie lease_until and finished_at to the status. */
  async markSucceeded(id: string, now: Date): Promise<void> {
    await this.jobs.update(
      { id, status: DeletionJobStatus.Running },
      {
        status: DeletionJobStatus.Succeeded,
        finishedAt: now,
        leaseUntil: null,
        nextAttemptAt: null,
      },
    );
  }

  /** Jobs whose worker died on the last attempt: nothing may take them again. */
  async failExhausted(now: Date): Promise<number> {
    const result = await this.jobs.update(
      {
        status: DeletionJobStatus.Running,
        leaseUntil: LessThanOrEqual(now),
        attempts: MoreThanOrEqual(MAX_ATTEMPTS),
      },
      {
        status: DeletionJobStatus.Failed,
        leaseUntil: null,
        nextAttemptAt: null,
        lastErrorCode: 'lease_expired',
      },
    );
    return result.affected ?? 0;
  }

  /** One statement; SKIP LOCKED: another instance takes another job instead of waiting. */
  async claimNext(now: Date, leaseUntil: Date): Promise<ClaimedDeletionJob | null> {
    const result = await this.jobs
      .createQueryBuilder()
      .update(DeletionJob)
      .set({
        status: DeletionJobStatus.Running,
        attempts: () => 'attempts + 1',
        leaseUntil,
        nextAttemptAt: null,
      })
      .where(
        `id = (SELECT j.id FROM deletion_jobs j
          WHERE (j.status = :queued AND j.next_attempt_at <= :now)
            OR (j.status = :running AND j.lease_until <= :now AND j.attempts < :max)
          ORDER BY COALESCE(j.next_attempt_at, j.lease_until) LIMIT 1 FOR UPDATE SKIP LOCKED)`,
        {
          queued: DeletionJobStatus.Queued,
          running: DeletionJobStatus.Running,
          now,
          max: MAX_ATTEMPTS,
        },
      )
      .returning('id, user_id, attempts, lease_until')
      .execute();
    const [row] = result.raw as ClaimedRow[];
    return row
      ? { id: row.id, userId: row.user_id, attempts: row.attempts, leaseUntil: row.lease_until }
      : null;
  }

  /** False = the lease is not the caller's any more and nothing was written. */
  scheduleRetry(
    id: string,
    leaseUntil: Date,
    errorCode: string,
    nextAttemptAt: Date,
  ): Promise<boolean> {
    return this.releaseLease(id, leaseUntil, DeletionJobStatus.Queued, errorCode, nextAttemptAt);
  }

  markFailed(id: string, leaseUntil: Date, errorCode: string): Promise<boolean> {
    return this.releaseLease(id, leaseUntil, DeletionJobStatus.Failed, errorCode, null);
  }

  private async releaseLease(
    id: string,
    leaseUntil: Date,
    status: DeletionJobStatus,
    errorCode: string,
    nextAttemptAt: Date | null,
  ): Promise<boolean> {
    const result = await this.jobs.update(
      { id, status: DeletionJobStatus.Running, leaseUntil },
      { status, leaseUntil: null, nextAttemptAt, lastErrorCode: errorCode.slice(0, 64) },
    );
    return result.affected === 1;
  }

  /** insert, not save: save would UPDATE the job of another user that has the same key. */
  async create(id: string, userId: string, tombstoneEmail: string, now: Date): Promise<void> {
    await this.jobs.insert({
      id,
      userId,
      tombstoneEmail,
      status: DeletionJobStatus.Queued,
      nextAttemptAt: now,
    });
  }

  /** The tombstone stays: a retry must write the same one. */
  async requeueFailed(id: string, now: Date): Promise<void> {
    await this.jobs.update(
      { id, status: DeletionJobStatus.Failed },
      {
        status: DeletionJobStatus.Queued,
        attempts: 0,
        nextAttemptAt: now,
        leaseUntil: null,
        lastErrorCode: null,
      },
    );
  }
}
