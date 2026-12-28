import { Injectable, OnApplicationBootstrap } from '@nestjs/common';

import { BackgroundTasks } from '@/core/background/background-tasks';
import { HUNG_AFTER_MS } from '@/core/background/background-tasks.constants';
import { errorCodeOrName } from '@/core/logging/error-code';

import { PhotoStorage } from '../../common/photo-storage';
import { PhotoStorageUnavailableError } from '../../common/photo-storage.types';
import {
  CLAIM_BATCH,
  CLEANUP_INTERVAL_NAME,
  MAX_ATTEMPTS,
  ORPHAN_AGE_MS,
  ORPHAN_SCAN_INTERVAL_NAME,
  RETRY_DELAY_MS,
} from './storage-cleanup.constants';
import { StorageCleanupAudit } from './storage-cleanup.audit';
import { StorageCleanupJobsRepository } from './storage-cleanup-jobs.repository';
import { StorageCleanupSettings } from './storage-cleanup.settings';
import type { ClaimedCleanupJob } from './storage-cleanup.types';

const codeOf = (error: unknown): string =>
  error instanceof PhotoStorageUnavailableError ? error.errorCode : errorCodeOrName(error);

/**
 * Course 3.1.5 §1.6. In-process timers; safe with several instances: a claimed job is locked
 * (SKIP LOCKED) and moved a minute ahead, and deleting twice is fine (`not_found` = success).
 */
@Injectable()
export class StorageCleanupWorker implements OnApplicationBootstrap {
  constructor(
    private readonly jobs: StorageCleanupJobsRepository,
    private readonly storage: PhotoStorage,
    private readonly settings: StorageCleanupSettings,
    private readonly tasks: BackgroundTasks,
    private readonly audit: StorageCleanupAudit,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.enabled) return;
    this.tasks.start({
      name: CLEANUP_INTERVAL_NAME,
      intervalMs: this.settings.intervalMs,
      hungAfterMs: HUNG_AFTER_MS,
      run: (signal) => this.runDue(new Date(), signal),
      onError: (error) => this.audit.tickFailed('cleanup', codeOf(error)),
    });
    this.tasks.start({
      name: ORPHAN_SCAN_INTERVAL_NAME,
      intervalMs: this.settings.orphanScanIntervalMs,
      hungAfterMs: HUNG_AFTER_MS,
      run: (signal) => this.reconcileOrphans(new Date(), signal),
      onError: (error) => this.audit.tickFailed('orphan_scan', codeOf(error)),
    });
  }

  /** Runs one batch of due jobs; returns how many were taken. */
  async runDue(now = new Date(), signal?: AbortSignal): Promise<number> {
    const referenced = await this.jobs.closeReferenced();
    if (referenced > 0) this.audit.referencedClosed(referenced);

    // A claim spends an attempt: none during shutdown.
    if (signal?.aborted) return 0;
    const claimed = await this.jobs.claimDue(
      now,
      CLAIM_BATCH,
      new Date(now.getTime() + RETRY_DELAY_MS),
    );
    for (const job of claimed) {
      // The rest of the batch returns in a minute with an attempt spent (a 5th claim gets a 6th try).
      if (signal?.aborted) break;
      await this.process(job);
    }
    return claimed.length;
  }

  /** Queues objects no profile points to that are older than an hour; returns how many. */
  async reconcileOrphans(now = new Date(), signal?: AbortSignal): Promise<number> {
    let queued = 0;
    try {
      const before = new Date(now.getTime() - ORPHAN_AGE_MS);
      for await (const keys of this.storage.listOlderThan(before)) {
        if (signal?.aborted) break;
        queued += await this.jobs.enqueueOrphans(keys, now);
      }
    } finally {
      // A later page may fail: what is queued already must still be on record.
      if (queued > 0) this.audit.orphansQueued(queued);
    }
    return queued;
  }

  private async process(job: ClaimedCleanupJob): Promise<void> {
    let result: 'deleted' | 'not_found';
    try {
      result = await this.storage.delete(job.objectKey);
    } catch (error) {
      // The attempt is already counted by claimDue; the 5th failure ends the job.
      if (job.attempts >= MAX_ATTEMPTS) {
        await this.mark(job, () => this.jobs.markFailed(job.id));
        this.audit.failed(job, codeOf(error));
      } else {
        this.audit.retryScheduled(job, codeOf(error));
      }
      return;
    }
    if (await this.mark(job, () => this.jobs.markSucceeded(job.id))) {
      this.audit.succeeded(job, result);
    }
  }

  /**
   * A status write that fails leaves the job queued: it comes back after the retry pause and
   * deleting again is safe. The rest of the batch goes on.
   */
  private async mark(job: ClaimedCleanupJob, write: () => Promise<void>): Promise<boolean> {
    try {
      await write();
      return true;
    } catch (error) {
      this.audit.markFailed(job, codeOf(error));
      return false;
    }
  }
}
