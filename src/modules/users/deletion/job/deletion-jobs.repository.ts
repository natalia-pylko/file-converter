import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { WITH_ROW_LOCK } from '@/core/database/row-lock';

import { DeletionJobStatus } from './deletion-job-status.enum';
import { DeletionJob } from './deletion-job.entity';

/** The only place that reads and writes `deletion_jobs`. */
@Injectable()
export class DeletionJobsRepository {
  constructor(@InjectRepository(DeletionJob) private readonly jobs: Repository<DeletionJob>) {}

  findById(id: string): Promise<DeletionJob | null> {
    return this.jobs.findOneBy({ id });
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
