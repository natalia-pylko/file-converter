import { Injectable, OnApplicationBootstrap } from '@nestjs/common';

import { BackgroundTasks } from '@/core/background/background-tasks';
import { errorCodeOrName } from '@/core/logging/error-code';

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
  RETENTION_HUNG_AFTER_MS,
  RETENTION_INTERVAL_NAME,
} from './history-retention.constants';
import { HistoryRetentionRepository } from './history-retention.repository';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Course 5.2.3: history older than the retention period goes, in small batches, on a timer. */
@Injectable()
export class HistoryRetentionWorker implements OnApplicationBootstrap {
  constructor(
    private readonly rows: HistoryRetentionRepository,
    private readonly settings: HistorySettings,
    private readonly tasks: BackgroundTasks,
    private readonly audit: HistoryAudit,
    private readonly storage: ResultStorage,
    private readonly staging: ResultStaging,
    private readonly files: ResultStorageAudit,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.retentionEnabled) return;
    this.tasks.start({
      name: RETENTION_INTERVAL_NAME,
      intervalMs: this.settings.retentionIntervalMs,
      firstRunDelayMs: RETENTION_FIRST_RUN_DELAY_MS,
      hungAfterMs: RETENTION_HUNG_AFTER_MS,
      run: (signal) => this.runOnce(new Date(), signal),
      onError: (error) => this.audit.retentionFailed(errorCodeOrName(error)),
    });
  }

  /** Deletes what is past retention, up to the per-run maximum; returns how many rows. */
  async runOnce(now = new Date(), signal?: AbortSignal): Promise<number> {
    const before = new Date(now.getTime() - this.settings.retentionDays * DAY_MS);
    const startedAt = Date.now();
    let total = 0;
    const skip: string[] = [];
    try {
      for (let batch = 0; batch < MAX_BATCHES_PER_TICK && !signal?.aborted; batch += 1) {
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
}
