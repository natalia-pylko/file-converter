import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

import { deleteStoredFiles, removeStagedCopies } from '../../storage/delete-stored-files';
import { ResultStaging } from '../../storage/result-staging';
import { ResultStorage } from '../../storage/result-storage';
import { ResultStorageAudit } from '../../storage/result-storage.audit';
import { HistoryAudit } from '../history.audit';
import { HistorySettings } from '../history.settings';
import {
  MAX_BATCHES_PER_TICK,
  RETENTION_BATCH,
  RETENTION_FIRST_RUN_DELAY_MS,
  RETENTION_FIRST_RUN_NAME,
  RETENTION_INTERVAL_NAME,
} from './history-retention.constants';
import { HistoryRetentionRepository } from './history-retention.repository';

const DAY_MS = 24 * 60 * 60 * 1000;

const codeOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : // Never a message: it may hold the query or its values.
      error instanceof Error
      ? error.name
      : 'unknown';

/** Course 5.2.3: history older than the retention period goes, in small batches, on a timer. */
@Injectable()
export class HistoryRetentionWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  /** A tick still running makes the next one skip: no overlap within one instance. */
  private running = false;

  constructor(
    private readonly rows: HistoryRetentionRepository,
    private readonly settings: HistorySettings,
    private readonly scheduler: SchedulerRegistry,
    private readonly audit: HistoryAudit,
    private readonly storage: ResultStorage,
    private readonly staging: ResultStaging,
    private readonly files: ResultStorageAudit,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.retentionEnabled) return;
    this.scheduler.addInterval(
      RETENTION_INTERVAL_NAME,
      setInterval(() => void this.tick(), this.settings.retentionIntervalMs),
    );
    this.scheduler.addTimeout(
      RETENTION_FIRST_RUN_NAME,
      setTimeout(() => void this.tick(), RETENTION_FIRST_RUN_DELAY_MS),
    );
  }

  onApplicationShutdown(): void {
    if (this.scheduler.doesExist('interval', RETENTION_INTERVAL_NAME)) {
      this.scheduler.deleteInterval(RETENTION_INTERVAL_NAME);
    }
    if (this.scheduler.doesExist('timeout', RETENTION_FIRST_RUN_NAME)) {
      this.scheduler.deleteTimeout(RETENTION_FIRST_RUN_NAME);
    }
  }

  /** Deletes what is past retention, up to the per-run maximum; returns how many rows. */
  async runOnce(now = new Date()): Promise<number> {
    const before = new Date(now.getTime() - this.settings.retentionDays * DAY_MS);
    const startedAt = Date.now();
    let total = 0;
    const skip: string[] = [];
    try {
      for (let batch = 0; batch < MAX_BATCHES_PER_TICK; batch += 1) {
        const batchResult = await this.rows.deleteOlderThan(
          before,
          RETENTION_BATCH,
          skip,
          async (rows) => {
            const cleared = await deleteStoredFiles(
              this.storage,
              this.files,
              'history_retention',
              rows,
            );
            const going = rows.filter((row) => row.key !== null && cleared.has(row.key));
            await removeStagedCopies(this.staging, going);
            return cleared;
          },
        );
        const { found, deleted, kept } = batchResult;
        total += deleted;
        skip.push(...kept);
        // Nothing deleted from a whole batch: the storage is down, the next run tries again.
        if (found < RETENTION_BATCH || deleted === 0) break;
      }
    } finally {
      // Batches done before a failure are deleted for good, so they are logged too.
      if (total > 0) this.audit.retentionDeleted(total, Date.now() - startedAt);
    }
    return total;
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.runOnce();
    } catch (error) {
      // A timer must never throw: the next tick tries again.
      this.audit.retentionFailed(codeOf(error));
    } finally {
      this.running = false;
    }
  }
}
