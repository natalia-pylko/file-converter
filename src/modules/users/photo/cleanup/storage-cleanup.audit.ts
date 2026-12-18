import { Injectable, Logger } from '@nestjs/common';

import type { ClaimedCleanupJob } from './storage-cleanup.types';

/** Course 3.1.5 §1.5: the job id stands for the object key, which never reaches the ordinary log. */
@Injectable()
export class StorageCleanupAudit {
  private readonly logger = new Logger('StorageCleanup');

  succeeded(job: ClaimedCleanupJob, result: 'deleted' | 'not_found'): void {
    this.logger.log({
      message: `Cleanup job done (${result})`,
      event: 'storage_cleanup_succeeded',
      result,
      ...this.fields(job),
    });
  }

  retryScheduled(job: ClaimedCleanupJob, errorCode: string): void {
    this.logger.warn({
      message: `Cleanup job failed, retry scheduled (attempt ${job.attempts})`,
      event: 'storage_cleanup_retry',
      result: 'retry',
      errorCode,
      ...this.fields(job),
    });
  }

  failed(job: ClaimedCleanupJob, errorCode: string): void {
    this.logger.error({
      message: `Cleanup job failed for good after ${job.attempts} attempts`,
      event: 'storage_cleanup_failed',
      result: 'failed',
      errorCode,
      ...this.fields(job),
    });
  }

  markFailed(job: ClaimedCleanupJob, errorCode: string): void {
    this.logger.error({
      message: 'Cleanup job status not saved, it will be retried',
      event: 'storage_cleanup_mark_failed',
      result: 'error',
      errorCode,
      ...this.fields(job),
    });
  }

  referencedClosed(count: number): void {
    this.logger.warn({
      message: `Cleanup jobs closed: key is in use again (${count})`,
      event: 'storage_cleanup_referenced',
      result: 'skipped',
      count,
    });
  }

  orphansQueued(count: number): void {
    this.logger.log({
      message: `Orphan photo objects queued (${count})`,
      event: 'storage_orphans_queued',
      result: 'ok',
      count,
    });
  }

  tickFailed(task: 'cleanup' | 'orphan_scan', errorCode: string): void {
    this.logger.error({
      message: `Storage ${task} tick failed`,
      event: 'storage_cleanup_tick_failed',
      result: 'error',
      task,
      errorCode,
    });
  }

  private fields(job: ClaimedCleanupJob) {
    return { jobId: job.id, reason: job.reason, attempt: job.attempts };
  }
}
