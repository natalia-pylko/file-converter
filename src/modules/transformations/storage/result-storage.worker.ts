import { Injectable, OnApplicationBootstrap } from '@nestjs/common';

import { BackgroundTasks } from '@/core/background/background-tasks';
import { HUNG_AFTER_MS } from '@/core/background/background-tasks.constants';
import { errorCodeOrName } from '@/core/logging/error-code';

import { deleteStoredFile } from './delete-stored-files';
import { ResultSaveRepository } from './result-save.repository';
import { ResultStaging } from './result-staging';
import { ResultStorage } from './result-storage';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import { ResultStorageAudit } from './result-storage.audit';
import {
  ABANDONED_COPY_AFTER_MS,
  ABANDONED_SWEEP_INTERVAL_MS,
  EXPIRE_BATCH,
  MAX_SAVE_RETRIES,
  PENDING_TIMEOUT_MS,
  SAVE_BATCH,
  STORAGE_WORKER_FIRST_RUN_DELAY_MS,
  STORAGE_WORKER_INTERVAL_NAME,
} from './result-storage.constants';
import { ResultStorageSettings } from './result-storage.settings';
import type { PendingRow, SaveOutcome, SaveReport } from './result-storage.types';

const DAY_MS = 24 * 60 * 60 * 1000;

interface SaveAttempt {
  outcome: SaveOutcome;
  errorCode?: string;
  causeCode?: string;
}

/** Writes staged results and drops expired files; safe with several instances (SKIP LOCKED). */
@Injectable()
export class ResultStorageWorker implements OnApplicationBootstrap {
  private sweptAt = 0;

  constructor(
    private readonly rows: ResultSaveRepository,
    private readonly staging: ResultStaging,
    private readonly storage: ResultStorage,
    private readonly settings: ResultStorageSettings,
    private readonly tasks: BackgroundTasks,
    private readonly audit: ResultStorageAudit,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.workerEnabled) return;
    this.tasks.start({
      name: STORAGE_WORKER_INTERVAL_NAME,
      intervalMs: this.settings.workerIntervalMs,
      firstRunDelayMs: STORAGE_WORKER_FIRST_RUN_DELAY_MS,
      hungAfterMs: HUNG_AFTER_MS,
      run: (signal) => this.runOnce(new Date(), signal),
      onError: (error) => this.audit.tickFailed(errorCodeOrName(error)),
    });
  }

  /** One run: writes a batch of pending results, then deletes a batch of expired files. */
  async runOnce(
    now = new Date(),
    signal?: AbortSignal,
  ): Promise<{ saved: number; expired: number }> {
    const saved = await this.savePending(now, signal);
    const expired = await this.deleteExpired(now, signal);
    await this.removeAbandonedCopies(now, signal);
    return { saved, expired };
  }

  /** Returns how many rows became `available`. */
  private async savePending(now: Date, signal?: AbortSignal): Promise<number> {
    let saved = 0;
    // One broken file must not hold back the rows behind it.
    const retried: string[] = [];
    for (let taken = 0; taken < SAVE_BATCH && !signal?.aborted; taken += 1) {
      let done: { key: string; report: SaveReport } | undefined;
      const found = await this.rows.processNextPending(retried, async (row) => {
        const startedAt = Date.now();
        const { outcome, errorCode, causeCode } = await this.save(row, now);
        done = {
          key: row.key,
          report: {
            userId: row.userId,
            transformationId: row.id,
            size: row.outputSize,
            result: outcome.status,
            ...(errorCode !== undefined && { errorCode }),
            ...(causeCode !== undefined && { causeCode }),
            durationMs: Date.now() - startedAt,
          },
        };
        return outcome;
      });
      if (!found || !done) break;

      // Only after the commit: a failed one needs the copy for the repeat.
      this.audit.saved(done.report);
      if (done.report.result === 'retry') {
        retried.push(done.report.transformationId);
        if (retried.length >= MAX_SAVE_RETRIES) break;
        continue;
      }
      if (done.report.result === 'available') saved += 1;
      await this.staging.remove(done.key);
    }
    return saved;
  }

  private async deleteExpired(now: Date, signal?: AbortSignal): Promise<number> {
    let expired = 0;
    // A stuck object must not hold back the files behind it.
    const retried: string[] = [];
    for (let taken = 0; taken < EXPIRE_BATCH && !signal?.aborted; taken += 1) {
      let deleted: boolean | undefined;
      const found = await this.rows.processNextExpired(now, retried, async (row) => {
        deleted = await deleteStoredFile(this.storage, this.audit, 'expired', row);
        if (!deleted) retried.push(row.id);
        return deleted ? 'deleted' : 'retry';
      });
      if (!found) break;
      if (deleted) expired += 1;
    }
    return expired;
  }

  /** Copies left by a crash or a failed removal: no row will ever delete them. */
  private async removeAbandonedCopies(now: Date, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;
    if (now.getTime() - this.sweptAt < ABANDONED_SWEEP_INTERVAL_MS) return;
    const keys = await this.staging.listOlderThan(
      new Date(now.getTime() - ABANDONED_COPY_AFTER_MS),
    );
    if (keys.length > 0) {
      const needed = await this.rows.findPendingKeys(keys);
      const abandoned = keys.filter((key) => !needed.has(key));
      let removed = 0;
      for (const key of abandoned) {
        if (signal?.aborted) break;
        if (await this.staging.remove(key)) removed += 1;
      }
      if (removed > 0) this.audit.abandonedRemoved(removed);
    }
    this.sweptAt = now.getTime();
  }

  private async save(row: PendingRow, now: Date): Promise<SaveAttempt> {
    try {
      const staged = await this.staging.open(row.key);
      if (!staged) return this.giveUp(row.key, 'staging_missing');
      try {
        await this.storage.save(row.key, staged.stream, staged.size);
      } finally {
        staged.stream.destroy();
      }
      const until = new Date(now.getTime() + this.settings.fileRetentionDays * DAY_MS);
      return { outcome: { status: 'available', until } };
    } catch (error) {
      if (!(error instanceof ResultStorageUnavailableError)) {
        return {
          ...(await this.giveUp(row.key, 'storage_failed')),
          causeCode: errorCodeOrName(error),
        };
      }
      if (now.getTime() - row.completedAt.getTime() > PENDING_TIMEOUT_MS) {
        return this.giveUp(row.key, 'storage_timeout');
      }
      return { outcome: { status: 'retry' }, errorCode: error.errorCode };
    }
  }

  /** An earlier run may have written the object and lost its commit: without the key it is lost. */
  private async giveUp(key: string, code: string): Promise<SaveAttempt> {
    try {
      await this.storage.delete(key);
      return { outcome: { status: 'error', code }, errorCode: code };
    } catch (error) {
      const errorCode =
        error instanceof ResultStorageUnavailableError ? error.errorCode : errorCodeOrName(error);
      return { outcome: { status: 'retry' }, errorCode };
    }
  }
}
