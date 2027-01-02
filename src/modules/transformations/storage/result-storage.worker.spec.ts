import { Readable } from 'node:stream';

import { Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

import { BackgroundTasks } from '@/core/background/background-tasks';
import type { BackgroundTask } from '@/core/background/background-tasks.types';

import type { ResultSaveRepository } from './result-save.repository';
import type { ResultStaging } from './result-staging';
import type { ResultStorage } from './result-storage';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import { ResultStorageAudit } from './result-storage.audit';
import {
  EXPIRE_BATCH,
  MAX_SAVE_RETRIES,
  SAVE_BATCH,
  STORAGE_WORKER_INTERVAL_NAME,
} from './result-storage.constants';
import type { ResultStorageSettings } from './result-storage.settings';
import type { ExpiredRow, PendingRow, SaveOutcome } from './result-storage.types';
import { ResultStorageWorker } from './result-storage.worker';

describe('ResultStorageWorker', () => {
  const NOW = new Date('2026-06-01T12:00:00Z');
  const UNTIL = new Date('2026-08-30T12:00:00Z');
  const INTERVAL_MS = 1000;
  const FIRST_RUN_MS = 10_000;
  const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
  const row = (n: number, ageMinutes = 1): PendingRow => ({
    id: `id-${n}`,
    userId: 'user-1',
    key: `key-${n}`,
    completedAt: minutesAgo(ageMinutes),
    outputSize: 20,
  });

  // What happened, in order: the copy must go only after the outcome is committed.
  let events: string[];
  let outcomes: SaveOutcome[];
  let pending: PendingRow[];
  let commitError: Error | null;
  let expired: ExpiredRow[];
  let expiryOutcomes: ('deleted' | 'retry')[];

  const rows = {
    processNextPending: jest.fn(),
    processNextExpired: jest.fn(),
    findPendingKeys: jest.fn(),
  };
  const staging = { open: jest.fn(), remove: jest.fn(), listOlderThan: jest.fn() };
  const storage = { save: jest.fn(), delete: jest.fn() };
  let scheduler: SchedulerRegistry;
  let tasks: BackgroundTasks;
  let start: jest.SpyInstance<void, [BackgroundTask]>;
  const audit = {
    saved: jest.fn(),
    deleted: jest.fn(),
    abandonedRemoved: jest.fn(),
    tickFailed: jest.fn(),
  };

  const workerWith = (
    workerEnabled = true,
    workerIntervalMs = INTERVAL_MS,
    log = audit as unknown as ResultStorageAudit,
  ) =>
    new ResultStorageWorker(
      rows as unknown as ResultSaveRepository,
      staging as unknown as ResultStaging,
      storage as unknown as ResultStorage,
      { fileRetentionDays: 90, workerEnabled, workerIntervalMs } as ResultStorageSettings,
      tasks,
      log,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: NOW });
    scheduler = new SchedulerRegistry();
    tasks = new BackgroundTasks(scheduler);
    start = jest.spyOn(tasks, 'start');
    events = [];
    outcomes = [];
    pending = [];
    commitError = null;
    // Like the real one: the oldest pending row that is not skipped.
    rows.processNextPending.mockImplementation(
      async (skip: readonly string[], work: (next: PendingRow) => Promise<SaveOutcome>) => {
        const next = pending.find((candidate) => !skip.includes(candidate.id));
        if (!next) return false;
        const outcome = await work(next);
        if (commitError) throw commitError;
        outcomes.push(outcome);
        events.push(`commit ${next.key}`);
        if (outcome.status !== 'retry') pending.splice(pending.indexOf(next), 1);
        return true;
      },
    );
    staging.open.mockImplementation(() =>
      Promise.resolve({ stream: Readable.from(['content']), size: 7 }),
    );
    staging.remove.mockImplementation((key: string) => {
      events.push(`remove ${key}`);
      return Promise.resolve(true);
    });
    staging.listOlderThan.mockResolvedValue([]);
    storage.save.mockResolvedValue(undefined);
    storage.delete.mockResolvedValue('deleted');
    expired = [];
    expiryOutcomes = [];
    rows.processNextExpired.mockImplementation(
      async (
        _now: Date,
        skip: readonly string[],
        work: (next: ExpiredRow) => Promise<'deleted' | 'retry'>,
      ) => {
        const next = expired.find((candidate) => !skip.includes(candidate.id));
        if (!next) return false;
        const outcome = await work(next);
        expiryOutcomes.push(outcome);
        if (outcome === 'deleted') expired.splice(expired.indexOf(next), 1);
        return true;
      },
    );
  });

  const old = (n: number): ExpiredRow => ({
    id: `id-${n}`,
    userId: 'user-1',
    key: `old-${n}`,
    size: 20,
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('writes the object: available for 90 days, the copy goes after the commit', async () => {
    pending = [row(1)];

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: 1, expired: 0 });

    expect(storage.save).toHaveBeenCalledWith('key-1', expect.any(Readable), 7);
    expect(outcomes).toEqual([{ status: 'available', until: UNTIL }]);
    expect(events).toEqual(['commit key-1', 'remove key-1']);
    expect(audit.saved).toHaveBeenCalledWith(
      expect.objectContaining({ transformationId: 'id-1', result: 'available', size: 20 }),
    );
  });

  it('one broken file does not hold back the rows behind it', async () => {
    pending = [row(1), row(2)];
    storage.save.mockRejectedValueOnce(new ResultStorageUnavailableError('EACCES'));

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: 1, expired: 0 });

    expect(pending).toEqual([row(1)]);
    expect(staging.remove.mock.calls).toEqual([['key-2']]);
  });

  it(`storage unavailable: rows stay with their copies, the run stops after ${MAX_SAVE_RETRIES}`, async () => {
    pending = Array.from({ length: MAX_SAVE_RETRIES + 1 }, (_, n) => row(n, 15));
    storage.save.mockRejectedValue(new ResultStorageUnavailableError('ENOSPC'));

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: 0, expired: 0 });

    expect(outcomes).toEqual(Array.from({ length: MAX_SAVE_RETRIES }, () => ({ status: 'retry' })));
    expect(staging.remove).not.toHaveBeenCalled();
    expect(audit.saved).toHaveBeenCalledWith(
      expect.objectContaining({ result: 'retry', errorCode: 'ENOSPC' }),
    );
  });

  it('storage unavailable for more than 15 minutes: storage_timeout, the copy goes', async () => {
    pending = [row(1, 16)];
    storage.save.mockRejectedValue(new ResultStorageUnavailableError('ENOSPC'));

    await workerWith().runOnce(NOW);

    expect(outcomes).toEqual([{ status: 'error', code: 'storage_timeout' }]);
    expect(events).toEqual(['commit key-1', 'remove key-1']);
  });

  it('no copy: staging_missing, the storage is not called', async () => {
    pending = [row(1)];
    staging.open.mockResolvedValue(null);

    await workerWith().runOnce(NOW);

    expect(outcomes).toEqual([{ status: 'error', code: 'staging_missing' }]);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it.each([
    [
      'storage_timeout',
      16,
      () => storage.save.mockRejectedValue(new ResultStorageUnavailableError('EIO')),
    ],
    ['staging_missing', 1, () => staging.open.mockResolvedValue(null)],
    ['storage_failed', 1, () => storage.save.mockRejectedValue(new TypeError('private'))],
  ])('%s: the object goes before the key', async (code, ageMinutes, breakIt) => {
    pending = [row(1, ageMinutes)];
    breakIt();
    storage.delete.mockImplementation((key: string) => {
      events.push(`delete ${key}`);
      return Promise.resolve('deleted');
    });

    await workerWith().runOnce(NOW);

    expect(outcomes).toEqual([{ status: 'error', code }]);
    expect(events).toEqual(['delete key-1', 'commit key-1', 'remove key-1']);
  });

  it.each([
    ['EACCES', new ResultStorageUnavailableError('EACCES')],
    ['TypeError', new TypeError('private')],
  ])('the object cannot be deleted (%s): the row keeps its key and copy', async (code, failure) => {
    pending = [row(1, 16)];
    storage.save.mockRejectedValue(new ResultStorageUnavailableError('EIO'));
    storage.delete.mockRejectedValue(failure);

    await workerWith().runOnce(NOW);

    expect(outcomes).toEqual([{ status: 'retry' }]);
    expect(staging.remove).not.toHaveBeenCalled();
    expect(audit.saved).toHaveBeenCalledWith(
      expect.objectContaining({ result: 'retry', errorCode: code }),
    );
  });

  it('an unexpected failure: storage_failed, the next row is still processed', async () => {
    pending = [row(1), row(2)];
    storage.save.mockRejectedValueOnce(new TypeError('private'));

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: 1, expired: 0 });

    expect(outcomes).toEqual([
      { status: 'error', code: 'storage_failed' },
      { status: 'available', until: UNTIL },
    ]);
  });

  it.each([
    ['its code', Object.assign(new Error('private /srv/key-1'), { code: 'EBADF' }), 'EBADF'],
    ['its class name', new TypeError('private /srv/key-1'), 'TypeError'],
  ])('the log of storage_failed names the cause by %s only', async (_case, failure, cause) => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    pending = [row(1)];
    storage.save.mockRejectedValue(failure);

    await workerWith(true, INTERVAL_MS, new ResultStorageAudit()).runOnce(NOW);

    expect(error.mock.calls).toEqual([
      [
        expect.objectContaining({
          event: 'transformation_file_save_failed',
          errorCode: 'storage_failed',
          causeCode: cause,
        }),
      ],
    ]);
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/private|srv|key-1/);
    error.mockRestore();
  });

  it('the outcome is not committed: the copy stays for the repeat', async () => {
    pending = [row(1)];
    commitError = new Error('db down');

    await expect(workerWith().runOnce(NOW)).rejects.toThrow('db down');

    expect(staging.remove).not.toHaveBeenCalled();
    expect(audit.saved).not.toHaveBeenCalled();
  });

  it(`takes at most ${SAVE_BATCH} rows in one run`, async () => {
    pending = Array.from({ length: SAVE_BATCH + 5 }, (_, n) => row(n));

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: SAVE_BATCH, expired: 0 });

    expect(pending).toHaveLength(5);
  });

  it('deletes the object of an expired file, taken by the given time', async () => {
    expired = [old(1)];

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: 0, expired: 1 });

    expect(storage.delete).toHaveBeenCalledWith('old-1');
    expect(rows.processNextExpired).toHaveBeenCalledWith(
      NOW,
      expect.any(Array),
      expect.any(Function),
    );
    expect(expiryOutcomes).toEqual(['deleted']);
    expect(audit.deleted.mock.calls).toEqual([
      [
        {
          reason: 'expired',
          userId: 'user-1',
          transformationId: 'id-1',
          size: 20,
          result: 'deleted',
          durationMs: 0,
        },
      ],
    ]);
  });

  it('an expired object that is already gone counts as deleted', async () => {
    expired = [old(1)];
    storage.delete.mockResolvedValue('not_found');

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: 0, expired: 1 });

    expect(expiryOutcomes).toEqual(['deleted']);
  });

  it('storage unavailable for expired files: the rows are left, each is tried once', async () => {
    expired = [old(1), old(2)];
    storage.delete.mockRejectedValue(new ResultStorageUnavailableError('EIO'));

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: 0, expired: 0 });

    expect(storage.delete.mock.calls).toEqual([['old-1'], ['old-2']]);
    expect(expired).toHaveLength(2);
    expect(audit.deleted.mock.calls).toMatchObject([[{ result: 'retry' }], [{ result: 'retry' }]]);
  });

  it('a stuck file does not block the next expired one', async () => {
    expired = [old(1), old(2)];
    storage.delete.mockRejectedValueOnce(new ResultStorageUnavailableError('EACCES'));

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: 0, expired: 1 });

    expect(expired).toEqual([old(1)]);
    expect(audit.deleted.mock.calls).toMatchObject([
      [{ transformationId: 'id-1', result: 'retry', errorCode: 'EACCES' }],
      [{ transformationId: 'id-2', result: 'deleted' }],
    ]);
  });

  it('removes old copies no pending row waits for, at most once an hour', async () => {
    staging.listOlderThan.mockResolvedValue(['needed', 'orphan']);
    rows.findPendingKeys.mockResolvedValue(new Set(['needed']));
    const worker = workerWith();

    await worker.runOnce(NOW);
    await worker.runOnce(new Date(NOW.getTime() + 59 * 60_000));

    expect(staging.listOlderThan.mock.calls).toEqual([[minutesAgo(60)]]);
    expect(staging.remove.mock.calls).toEqual([['orphan']]);
    expect(audit.abandonedRemoved.mock.calls).toEqual([[1]]);

    await worker.runOnce(new Date(NOW.getTime() + 60 * 60_000));
    expect(staging.listOlderThan).toHaveBeenCalledTimes(2);
  });

  it('counts only the abandoned copies that were removed', async () => {
    staging.listOlderThan.mockResolvedValue(['stuck', 'orphan']);
    rows.findPendingKeys.mockResolvedValue(new Set());
    staging.remove.mockResolvedValueOnce(false);

    await workerWith().runOnce(NOW);

    expect(staging.remove.mock.calls).toEqual([['stuck'], ['orphan']]);
    expect(audit.abandonedRemoved.mock.calls).toEqual([[1]]);
  });

  it(`deletes at most ${EXPIRE_BATCH} expired files in one run`, async () => {
    expired = Array.from({ length: EXPIRE_BATCH + 5 }, (_, n) => old(n));

    await expect(workerWith().runOnce(NOW)).resolves.toEqual({ saved: 0, expired: EXPIRE_BATCH });

    expect(expired).toHaveLength(5);
  });

  it('runs 10 seconds after bootstrap and then on the interval', async () => {
    workerWith(true, 6 * FIRST_RUN_MS).onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(FIRST_RUN_MS - 1);
    expect(rows.processNextPending).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(rows.processNextPending).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(5 * FIRST_RUN_MS);
    expect(rows.processNextPending).toHaveBeenCalledTimes(2);
  });

  it('a failing tick is reported by its code and the next one tries again', async () => {
    rows.processNextPending.mockRejectedValue(
      Object.assign(new Error('private'), { code: 'ECONNREFUSED' }),
    );
    workerWith().onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(2 * INTERVAL_MS);

    expect(audit.tickFailed.mock.calls).toEqual([['ECONNREFUSED'], ['ECONNREFUSED']]);
  });

  it('starts the task under its name, with the configured interval', () => {
    workerWith(true, 5000).onApplicationBootstrap();

    expect(start.mock.calls.map(([task]) => task)).toEqual([
      expect.objectContaining({
        name: STORAGE_WORKER_INTERVAL_NAME,
        intervalMs: 5000,
        firstRunDelayMs: FIRST_RUN_MS,
        hungAfterMs: 5 * 60_000,
      }),
    ]);
    expect(scheduler.getIntervals()).toEqual([STORAGE_WORKER_INTERVAL_NAME]);
  });

  it('aborted while saving: the current row ends, no other row is taken', async () => {
    pending = [row(1), row(2)];
    expired = [old(1)];
    staging.listOlderThan.mockResolvedValue(['orphan']);
    rows.findPendingKeys.mockResolvedValue(new Set());
    const stop = new AbortController();
    storage.save.mockImplementation(() => {
      stop.abort();
      return Promise.resolve();
    });

    await expect(workerWith().runOnce(NOW, stop.signal)).resolves.toEqual({
      saved: 1,
      expired: 0,
    });

    expect(pending).toEqual([row(2)]);
    expect(expired).toEqual([old(1)]);
    expect(events).toEqual(['commit key-1', 'remove key-1']);
  });

  it('aborted while deleting expired files: the next one is not taken', async () => {
    expired = [old(1), old(2)];
    const stop = new AbortController();
    storage.delete.mockImplementation(() => {
      stop.abort();
      return Promise.resolve('deleted');
    });

    await expect(workerWith().runOnce(NOW, stop.signal)).resolves.toEqual({
      saved: 0,
      expired: 1,
    });

    expect(expired).toEqual([old(2)]);
  });

  it('aborted while removing abandoned copies: the next one is not removed', async () => {
    staging.listOlderThan.mockResolvedValue(['first', 'second']);
    rows.findPendingKeys.mockResolvedValue(new Set());
    const stop = new AbortController();
    staging.remove.mockImplementation(() => {
      stop.abort();
      return Promise.resolve(true);
    });

    await workerWith().runOnce(NOW, stop.signal);

    expect(staging.remove.mock.calls).toEqual([['first']]);
    expect(audit.abandonedRemoved.mock.calls).toEqual([[1]]);
  });

  it('shutdown aborts the run of the timer, waits for it and leaves no timers', async () => {
    pending = [row(1), row(2)];
    let finish: () => void = () => undefined;
    storage.save.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    workerWith().onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(INTERVAL_MS);

    let stopped = false;
    const shutdown = tasks.beforeApplicationShutdown().then(() => (stopped = true));
    await jest.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    finish();
    await shutdown;

    expect(pending).toEqual([row(2)]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('starts no timer when disabled', async () => {
    pending = [row(1)];
    workerWith(false).onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(FIRST_RUN_MS);

    expect(start).not.toHaveBeenCalled();
    expect(scheduler.getIntervals()).toEqual([]);
    expect(rows.processNextPending).not.toHaveBeenCalled();
  });
});
