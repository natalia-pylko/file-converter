import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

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
  STORAGE_WORKER_FIRST_RUN_NAME,
  STORAGE_WORKER_INTERVAL_NAME,
} from './result-storage.constants';
import { ResultStorageSettings } from './result-storage.settings';
import type { PendingRow, SaveOutcome, SaveReport } from './result-storage.types';

const DAY_MS = 24 * 60 * 60 * 1000;

const codeOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : // Never a message: it may hold a path or a query.
      error instanceof Error
      ? error.name
      : 'unknown';

interface SaveAttempt {
  outcome: SaveOutcome;
  errorCode?: string;
  causeCode?: string;
}

/** Writes staged results and drops expired files; safe with several instances (SKIP LOCKED). */
@Injectable()
export class ResultStorageWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  /** A tick still running makes the next one skip; shutdown waits for it. */
  private current: Promise<void> | null = null;
  private sweptAt = 0;

  constructor(
    private readonly rows: ResultSaveRepository,
    private readonly staging: ResultStaging,
    private readonly storage: ResultStorage,
    private readonly settings: ResultStorageSettings,
    private readonly scheduler: SchedulerRegistry,
    private readonly audit: ResultStorageAudit,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.workerEnabled) return;
    this.scheduler.addInterval(
      STORAGE_WORKER_INTERVAL_NAME,
      setInterval(() => this.tick(), this.settings.workerIntervalMs),
    );
    this.scheduler.addTimeout(
      STORAGE_WORKER_FIRST_RUN_NAME,
      setTimeout(() => this.tick(), STORAGE_WORKER_FIRST_RUN_DELAY_MS),
    );
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.scheduler.doesExist('interval', STORAGE_WORKER_INTERVAL_NAME)) {
      this.scheduler.deleteInterval(STORAGE_WORKER_INTERVAL_NAME);
    }
    if (this.scheduler.doesExist('timeout', STORAGE_WORKER_FIRST_RUN_NAME)) {
      this.scheduler.deleteTimeout(STORAGE_WORKER_FIRST_RUN_NAME);
    }
    // The pool closes after this hook: not in the middle of a transaction.
    await this.current;
  }

  /** One run: writes a batch of pending results, then deletes a batch of expired files. */
  async runOnce(now = new Date()): Promise<{ saved: number; expired: number }> {
    const saved = await this.savePending(now);
    const expired = await this.deleteExpired(now);
    await this.removeAbandonedCopies(now);
    return { saved, expired };
  }

  /** Returns how many rows became `available`. */
  private async savePending(now: Date): Promise<number> {
    let saved = 0;
    // One broken file must not hold back the rows behind it.
    const retried: string[] = [];
    for (let taken = 0; taken < SAVE_BATCH; taken += 1) {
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

  private async deleteExpired(now: Date): Promise<number> {
    let expired = 0;
    // A stuck object must not hold back the files behind it.
    const retried: string[] = [];
    for (let taken = 0; taken < EXPIRE_BATCH; taken += 1) {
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
  private async removeAbandonedCopies(now: Date): Promise<void> {
    if (now.getTime() - this.sweptAt < ABANDONED_SWEEP_INTERVAL_MS) return;
    const keys = await this.staging.listOlderThan(
      new Date(now.getTime() - ABANDONED_COPY_AFTER_MS),
    );
    if (keys.length > 0) {
      const needed = await this.rows.findPendingKeys(keys);
      const abandoned = keys.filter((key) => !needed.has(key));
      let removed = 0;
      for (const key of abandoned) if (await this.staging.remove(key)) removed += 1;
      if (removed > 0) this.audit.abandonedRemoved(removed);
    }
    this.sweptAt = now.getTime();
  }

  private async save(row: PendingRow, now: Date): Promise<SaveAttempt> {
    try {
      const content = await this.staging.open(row.key);
      if (!content) return this.giveUp(row.key, 'staging_missing');
      try {
        await this.storage.save(row.key, content);
      } finally {
        content.destroy();
      }
      const until = new Date(now.getTime() + this.settings.fileRetentionDays * DAY_MS);
      return { outcome: { status: 'available', until } };
    } catch (error) {
      if (!(error instanceof ResultStorageUnavailableError)) {
        return { ...(await this.giveUp(row.key, 'storage_failed')), causeCode: codeOf(error) };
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
        error instanceof ResultStorageUnavailableError ? error.errorCode : codeOf(error);
      return { outcome: { status: 'retry' }, errorCode };
    }
  }

  private tick(): void {
    if (this.current) return;
    this.current = this.runOnce()
      // A timer must never throw: the next tick tries again.
      .then(
        () => undefined,
        (error: unknown) => this.audit.tickFailed(codeOf(error)),
      )
      .finally(() => {
        this.current = null;
      });
  }
}
