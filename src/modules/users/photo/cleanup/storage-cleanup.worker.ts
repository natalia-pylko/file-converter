import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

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
  error instanceof PhotoStorageUnavailableError
    ? error.errorCode
    : typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : // A bug has no code: its class name still points somewhere (never a message: it may hold a path).
        error instanceof Error
        ? error.name
        : 'unknown';

/**
 * Course 3.1.5 §1.6. In-process timers; safe with several instances: a claimed job is locked
 * (SKIP LOCKED) and moved a minute ahead, and deleting twice is fine (`not_found` = success).
 */
@Injectable()
export class StorageCleanupWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  /** A tick still running makes the next one skip: no overlap within one instance. */
  private running = { cleanup: false, orphanScan: false };

  constructor(
    private readonly jobs: StorageCleanupJobsRepository,
    private readonly storage: PhotoStorage,
    private readonly settings: StorageCleanupSettings,
    private readonly scheduler: SchedulerRegistry,
    private readonly audit: StorageCleanupAudit,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.enabled) return;
    this.scheduler.addInterval(
      CLEANUP_INTERVAL_NAME,
      setInterval(() => void this.tick('cleanup'), this.settings.intervalMs),
    );
    this.scheduler.addInterval(
      ORPHAN_SCAN_INTERVAL_NAME,
      setInterval(() => void this.tick('orphanScan'), this.settings.orphanScanIntervalMs),
    );
  }

  onApplicationShutdown(): void {
    for (const name of [CLEANUP_INTERVAL_NAME, ORPHAN_SCAN_INTERVAL_NAME]) {
      if (this.scheduler.doesExist('interval', name)) this.scheduler.deleteInterval(name);
    }
  }

  /** Runs one batch of due jobs; returns how many were taken. */
  async runDue(now = new Date()): Promise<number> {
    const referenced = await this.jobs.closeReferenced();
    if (referenced > 0) this.audit.referencedClosed(referenced);

    const claimed = await this.jobs.claimDue(
      now,
      CLAIM_BATCH,
      new Date(now.getTime() + RETRY_DELAY_MS),
    );
    for (const job of claimed) {
      await this.process(job);
    }
    return claimed.length;
  }

  /** Queues objects no profile points to that are older than an hour; returns how many. */
  async reconcileOrphans(now = new Date()): Promise<number> {
    const keys = await this.storage.listOlderThan(new Date(now.getTime() - ORPHAN_AGE_MS));
    const queued = await this.jobs.enqueueOrphans(keys, now);
    if (queued > 0) this.audit.orphansQueued(queued);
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

  private async tick(task: 'cleanup' | 'orphanScan'): Promise<void> {
    if (this.running[task]) return;
    this.running[task] = true;
    try {
      await (task === 'cleanup' ? this.runDue() : this.reconcileOrphans());
    } catch (error) {
      // A timer must never throw: the next tick tries again.
      this.audit.tickFailed(task === 'cleanup' ? 'cleanup' : 'orphan_scan', codeOf(error));
    } finally {
      this.running[task] = false;
    }
  }
}
