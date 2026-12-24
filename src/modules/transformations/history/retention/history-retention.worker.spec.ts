import type { SchedulerRegistry } from '@nestjs/schedule';

import { StorageStatus } from '../../storage-status.enum';
import type { ResultStaging } from '../../storage/result-staging';
import type { ResultStorage } from '../../storage/result-storage';
import { ResultStorageUnavailableError } from '../../storage/result-storage-unavailable.error';
import type { ResultStorageAudit } from '../../storage/result-storage.audit';
import type { StoredRow } from '../../storage/result-storage.types';
import type { HistoryAudit } from '../history.audit';
import type { HistorySettings } from '../history.settings';
import {
  RETENTION_FIRST_RUN_DELAY_MS,
  RETENTION_FIRST_RUN_NAME,
  RETENTION_INTERVAL_NAME,
} from './history-retention.constants';
import type { HistoryRetentionRepository } from './history-retention.repository';
import { HistoryRetentionWorker } from './history-retention.worker';

describe('HistoryRetentionWorker', () => {
  const NOW = new Date('2026-06-01T12:00:00Z');
  const CUTOFF = new Date('2026-03-03T12:00:00Z');
  const INTERVAL_MS = 1000;
  const rows = { deleteOlderThan: jest.fn() };
  const scheduler = {
    addInterval: jest.fn(),
    addTimeout: jest.fn(),
    doesExist: jest.fn(),
    deleteInterval: jest.fn(),
    deleteTimeout: jest.fn(),
  };
  const audit = { retentionDeleted: jest.fn(), retentionFailed: jest.fn() };
  const storage = { delete: jest.fn() };
  const staging = { remove: jest.fn() };
  const files = { deleted: jest.fn() };
  const batch = (found: number, kept: string[] = []) => ({
    found,
    deleted: found - kept.length,
    kept,
  });
  const workerWith = (retentionEnabled = true, retentionIntervalMs = INTERVAL_MS) =>
    new HistoryRetentionWorker(
      rows as unknown as HistoryRetentionRepository,
      {
        retentionDays: 90,
        retentionEnabled,
        retentionIntervalMs,
      } as HistorySettings,
      scheduler as unknown as SchedulerRegistry,
      audit as unknown as HistoryAudit,
      storage as unknown as ResultStorage,
      staging as unknown as ResultStaging,
      files as unknown as ResultStorageAudit,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: NOW });
    rows.deleteOlderThan.mockResolvedValue(batch(0));
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('takes the next batch after a full one and stops after a partial one', async () => {
    rows.deleteOlderThan.mockResolvedValueOnce(batch(500)).mockResolvedValueOnce(batch(7));

    await expect(workerWith().runOnce(NOW)).resolves.toBe(507);

    expect(rows.deleteOlderThan.mock.calls).toEqual([
      [CUTOFF, 500, expect.any(Array), expect.any(Function)],
      [CUTOFF, 500, expect.any(Array), expect.any(Function)],
    ]);
    expect(audit.retentionDeleted).toHaveBeenCalledWith(507, 0);
  });

  it('a kept row neither ends the run nor is taken again in it', async () => {
    rows.deleteOlderThan
      .mockResolvedValueOnce(batch(500, ['stuck']))
      .mockResolvedValueOnce(batch(7));

    await expect(workerWith().runOnce(NOW)).resolves.toBe(506);

    expect(rows.deleteOlderThan).toHaveBeenLastCalledWith(
      CUTOFF,
      500,
      ['stuck'],
      expect.any(Function),
    );
  });

  it('stops when nothing of a full batch could be deleted', async () => {
    rows.deleteOlderThan.mockResolvedValue({ found: 500, deleted: 0, kept: ['stuck'] });

    await expect(workerWith().runOnce(NOW)).resolves.toBe(0);

    expect(rows.deleteOlderThan).toHaveBeenCalledTimes(1);
  });

  describe('rows with stored files', () => {
    let events: string[];
    let table: StoredRow[];

    beforeEach(() => {
      events = [];
      table = [
        { id: 't1', userId: 'u1', size: 5, key: 'a', storageStatus: StorageStatus.Available },
        { id: 't2', userId: 'u1', size: 5, key: 'b', storageStatus: StorageStatus.Pending },
        { id: 't3', userId: 'u1', size: 5, key: null, storageStatus: StorageStatus.NotRequested },
      ];
      // Like the real one: a row whose key is not cleared stays.
      rows.deleteOlderThan.mockImplementation(
        async (
          _before: Date,
          _batch: number,
          _skip: readonly string[],
          beforeDelete: (found: StoredRow[]) => Promise<ReadonlySet<string>>,
        ) => {
          const cleared = await beforeDelete(table);
          const left = table.filter((row) => row.key !== null && !cleared.has(row.key));
          const result = {
            found: table.length,
            deleted: table.length - left.length,
            kept: left.map((row) => row.id),
          };
          table = left;
          events.push('delete rows');
          return result;
        },
      );
      storage.delete.mockImplementation((key: string) => {
        events.push(`delete object ${key}`);
        return Promise.resolve('deleted');
      });
    });

    it('deletes the objects before the rows', async () => {
      await expect(workerWith().runOnce(NOW)).resolves.toBe(3);

      expect(events).toEqual(['delete object a', 'delete object b', 'delete rows']);
      expect(staging.remove.mock.calls).toEqual([['b']]);
    });

    it('one object fails: only its row stays', async () => {
      storage.delete.mockImplementation((key: string) =>
        key === 'b'
          ? Promise.reject(new ResultStorageUnavailableError('EIO'))
          : Promise.resolve('deleted'),
      );

      await expect(workerWith().runOnce(NOW)).resolves.toBe(2);

      expect(table).toEqual([
        { id: 't2', userId: 'u1', size: 5, key: 'b', storageStatus: StorageStatus.Pending },
      ]);
      expect(staging.remove).not.toHaveBeenCalled();
    });
  });

  it('deletes at most 20 batches in one run', async () => {
    rows.deleteOlderThan.mockResolvedValue(batch(500));

    await expect(workerWith().runOnce(NOW)).resolves.toBe(10_000);

    expect(rows.deleteOlderThan).toHaveBeenCalledTimes(20);
  });

  it('logs nothing when there was nothing to delete', async () => {
    await expect(workerWith().runOnce(NOW)).resolves.toBe(0);

    expect(rows.deleteOlderThan).toHaveBeenCalledTimes(1);
    expect(audit.retentionDeleted).not.toHaveBeenCalled();
  });

  it('a failing tick is reported, does not throw, and the next one tries again', async () => {
    rows.deleteOlderThan.mockRejectedValue(
      Object.assign(new Error('private'), { code: 'ECONNREFUSED' }),
    );
    workerWith().onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(INTERVAL_MS);
    await jest.advanceTimersByTimeAsync(INTERVAL_MS);

    expect(audit.retentionFailed.mock.calls).toEqual([['ECONNREFUSED'], ['ECONNREFUSED']]);
  });

  it('a failure after a full batch: the deleted rows are logged as well as the error', async () => {
    rows.deleteOlderThan
      .mockResolvedValueOnce(batch(500))
      .mockRejectedValueOnce(Object.assign(new Error('private'), { code: 'ECONNREFUSED' }));
    workerWith().onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(INTERVAL_MS);

    expect(audit.retentionDeleted).toHaveBeenCalledWith(500, 0);
    expect(audit.retentionFailed).toHaveBeenCalledWith('ECONNREFUSED');
  });

  it('makes the first run shortly after bootstrap, before the interval fires', async () => {
    workerWith(true, 60 * RETENTION_FIRST_RUN_DELAY_MS).onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(RETENTION_FIRST_RUN_DELAY_MS - 1);
    expect(rows.deleteOlderThan).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(rows.deleteOlderThan).toHaveBeenCalledTimes(1);
  });

  it('skips an interval tick while the first run is still going', async () => {
    rows.deleteOlderThan.mockReturnValue(new Promise<number>(() => undefined));
    workerWith(true, 1.5 * RETENTION_FIRST_RUN_DELAY_MS).onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(RETENTION_FIRST_RUN_DELAY_MS);
    expect(rows.deleteOlderThan).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(RETENTION_FIRST_RUN_DELAY_MS);
    expect(rows.deleteOlderThan).toHaveBeenCalledTimes(1);
  });

  it('removes its timers on shutdown', () => {
    scheduler.doesExist.mockReturnValue(true);
    const worker = workerWith();
    worker.onApplicationBootstrap();

    worker.onApplicationShutdown();

    expect(scheduler.deleteInterval).toHaveBeenCalledWith(RETENTION_INTERVAL_NAME);
    expect(scheduler.deleteTimeout).toHaveBeenCalledWith(RETENTION_FIRST_RUN_NAME);
  });

  it('skips a tick while the previous one is still running', async () => {
    let finish: (deleted: number) => void = () => undefined;
    rows.deleteOlderThan.mockReturnValue(new Promise<number>((resolve) => (finish = resolve)));
    workerWith().onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(2 * INTERVAL_MS);
    expect(rows.deleteOlderThan).toHaveBeenCalledTimes(1);

    finish(0);
    await jest.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(rows.deleteOlderThan).toHaveBeenCalledTimes(2);
  });

  it('starts no timer when retention is disabled', async () => {
    workerWith(false).onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(RETENTION_FIRST_RUN_DELAY_MS);

    expect(scheduler.addInterval).not.toHaveBeenCalled();
    expect(scheduler.addTimeout).not.toHaveBeenCalled();
    expect(rows.deleteOlderThan).not.toHaveBeenCalled();
  });
});
