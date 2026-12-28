import { Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

import { BackgroundTasks } from '@/core/background/background-tasks';
import type { BackgroundTask } from '@/core/background/background-tasks.types';

import type { PhotoStorage } from '../../common/photo-storage';
import { PhotoStorageUnavailableError } from '../../common/photo-storage.types';
import { CleanupJobReason } from './cleanup-job-reason.enum';
import { CLEANUP_INTERVAL_NAME, ORPHAN_SCAN_INTERVAL_NAME } from './storage-cleanup.constants';
import { StorageCleanupAudit } from './storage-cleanup.audit';
import type { StorageCleanupJobsRepository } from './storage-cleanup-jobs.repository';
import type { StorageCleanupSettings } from './storage-cleanup.settings';
import type { ClaimedCleanupJob } from './storage-cleanup.types';
import { StorageCleanupWorker } from './storage-cleanup.worker';

/** The pages of a scan; `failure` breaks it after them. */
async function* pagesOf(pages: string[][], failure?: Error): AsyncGenerator<string[]> {
  for (const page of pages) yield await Promise.resolve(page);
  if (failure) throw failure;
}

describe('StorageCleanupWorker', () => {
  const NOW = new Date('2026-06-01T12:00:00Z');
  const jobs = {
    claimDue: jest.fn(),
    markSucceeded: jest.fn(),
    markFailed: jest.fn(),
    closeReferenced: jest.fn(),
    enqueueOrphans: jest.fn(),
  };
  const storage = { delete: jest.fn(), listOlderThan: jest.fn() };
  let scheduler: SchedulerRegistry;
  let tasks: BackgroundTasks;
  let start: jest.SpyInstance<void, [BackgroundTask]>;
  const audit = {
    succeeded: jest.fn(),
    retryScheduled: jest.fn(),
    failed: jest.fn(),
    referencedClosed: jest.fn(),
    orphansQueued: jest.fn(),
    tickFailed: jest.fn(),
    markFailed: jest.fn(),
  };
  const workerWith = (enabled = false) =>
    new StorageCleanupWorker(
      jobs as unknown as StorageCleanupJobsRepository,
      storage as unknown as PhotoStorage,
      { enabled, intervalMs: 1000, orphanScanIntervalMs: 60000 } as StorageCleanupSettings,
      tasks,
      audit as unknown as StorageCleanupAudit,
    );
  const job = (attempts: number): ClaimedCleanupJob => ({
    id: 'job-1',
    objectKey: 'secret-key',
    reason: CleanupJobReason.PhotoReplaced,
    attempts,
  });

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    jobs.closeReferenced.mockResolvedValue(0);
    scheduler = new SchedulerRegistry();
    tasks = new BackgroundTasks(scheduler);
    start = jest.spyOn(tasks, 'start');
  });

  it('claims with the retry pause of one minute', async () => {
    jobs.claimDue.mockResolvedValue([]);

    await workerWith().runDue(NOW);

    expect(jobs.claimDue).toHaveBeenCalledWith(NOW, 20, new Date('2026-06-01T12:01:00Z'));
  });

  it.each(['deleted', 'not_found'])('storage answers %s: the job succeeded', async (result) => {
    jobs.claimDue.mockResolvedValue([job(1)]);
    storage.delete.mockResolvedValue(result);

    await expect(workerWith().runDue(NOW)).resolves.toBe(1);

    expect(storage.delete).toHaveBeenCalledWith('secret-key');
    expect(jobs.markSucceeded).toHaveBeenCalledWith('job-1');
    expect(jobs.markFailed).not.toHaveBeenCalled();
  });

  it.each([1, 4])('failure on attempt %i: stays queued for the retry', async (attempts) => {
    jobs.claimDue.mockResolvedValue([job(attempts)]);
    storage.delete.mockRejectedValue(new PhotoStorageUnavailableError('EIO'));

    await workerWith().runDue(NOW);

    expect(jobs.markSucceeded).not.toHaveBeenCalled();
    expect(jobs.markFailed).not.toHaveBeenCalled();
    expect(audit.retryScheduled).toHaveBeenCalledWith(job(attempts), 'EIO');
  });

  it('failure on the 5th attempt: failed for good', async () => {
    jobs.claimDue.mockResolvedValue([job(5)]);
    storage.delete.mockRejectedValue(new PhotoStorageUnavailableError('EIO'));

    await workerWith().runDue(NOW);

    expect(jobs.markFailed).toHaveBeenCalledWith('job-1');
    expect(audit.failed).toHaveBeenCalledWith(job(5), 'EIO');
  });

  it('one failing job does not stop the batch', async () => {
    jobs.claimDue.mockResolvedValue([job(1), { ...job(1), id: 'job-2', objectKey: 'k2' }]);
    storage.delete.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('deleted');

    await workerWith().runDue(NOW);

    expect(jobs.markSucceeded).toHaveBeenCalledWith('job-2');
  });

  it('a status write that fails does not stop the batch or count as a delete failure', async () => {
    jobs.claimDue.mockResolvedValue([job(5), { ...job(1), id: 'job-2', objectKey: 'k2' }]);
    storage.delete.mockResolvedValue('deleted');
    jobs.markSucceeded.mockRejectedValueOnce(new Error('db blip')).mockResolvedValueOnce(undefined);

    await workerWith().runDue(NOW);

    expect(jobs.markFailed).not.toHaveBeenCalled();
    expect(audit.markFailed).toHaveBeenCalledWith(job(5), 'Error');
    expect(jobs.markSucceeded).toHaveBeenLastCalledWith('job-2');
    expect(audit.succeeded).toHaveBeenCalledTimes(1);
  });

  it('the object key never reaches the log, the job id stands for it', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      });
    }
    const worker = new StorageCleanupWorker(
      jobs as unknown as StorageCleanupJobsRepository,
      storage as unknown as PhotoStorage,
      { enabled: false } as StorageCleanupSettings,
      tasks,
      new StorageCleanupAudit(),
    );
    jobs.claimDue.mockResolvedValue([job(1), { ...job(5), id: 'job-2' }]);
    storage.delete
      .mockResolvedValueOnce('deleted')
      .mockRejectedValueOnce(new PhotoStorageUnavailableError('EIO'));

    await worker.runDue(NOW);

    const text = JSON.stringify(logged);
    expect(text).toContain('job-1');
    expect(text).toContain('storage_cleanup_failed');
    expect(text).not.toContain('secret-key');
  });

  it('orphans: keys older than one hour are queued, one insert per page', async () => {
    storage.listOlderThan.mockReturnValue(pagesOf([['a', 'b'], ['c']]));
    jobs.enqueueOrphans.mockResolvedValueOnce(2).mockResolvedValueOnce(1);

    await expect(workerWith().reconcileOrphans(NOW)).resolves.toBe(3);

    expect(storage.listOlderThan).toHaveBeenCalledWith(new Date('2026-06-01T11:00:00Z'));
    expect(jobs.enqueueOrphans.mock.calls).toEqual([
      [['a', 'b'], NOW],
      [['c'], NOW],
    ]);
    expect(audit.orphansQueued.mock.calls).toEqual([[3]]);
  });

  it('orphans: an abort leaves the next pages alone', async () => {
    storage.listOlderThan.mockReturnValue(pagesOf([['a'], ['b']]));
    const stop = new AbortController();
    jobs.enqueueOrphans.mockImplementation(() => {
      stop.abort();
      return Promise.resolve(1);
    });

    await expect(workerWith().reconcileOrphans(NOW, stop.signal)).resolves.toBe(1);

    expect(jobs.enqueueOrphans.mock.calls).toEqual([[['a'], NOW]]);
  });

  it('orphans: a failure on the second page keeps the count of the first', async () => {
    storage.listOlderThan.mockReturnValue(
      pagesOf([['a']], new PhotoStorageUnavailableError('EIO')),
    );
    jobs.enqueueOrphans.mockResolvedValue(1);

    await expect(workerWith().reconcileOrphans(NOW)).rejects.toMatchObject({ errorCode: 'EIO' });

    expect(audit.orphansQueued.mock.calls).toEqual([[1]]);
  });

  it('orphans: the timer task hands its stop signal to the scan', async () => {
    start.mockImplementation(() => undefined);
    storage.listOlderThan.mockReturnValue(pagesOf([['a']]));
    workerWith(true).onApplicationBootstrap();
    const scan = start.mock.calls[1][0];

    await scan.run(AbortSignal.abort());

    expect(storage.listOlderThan).toHaveBeenCalled();
    expect(jobs.enqueueOrphans).not.toHaveBeenCalled();
  });

  it('aborted: the current job ends, the rest of the claimed batch is left', async () => {
    jobs.claimDue.mockResolvedValue([job(1), { ...job(1), id: 'job-2', objectKey: 'k2' }]);
    const stop = new AbortController();
    storage.delete.mockImplementation(() => {
      stop.abort();
      return Promise.resolve('deleted');
    });

    await workerWith().runDue(NOW, stop.signal);

    expect(storage.delete.mock.calls).toEqual([['secret-key']]);
    expect(jobs.markSucceeded.mock.calls).toEqual([['job-1']]);
  });

  it('aborted before the claim: nothing is claimed, no attempt is spent', async () => {
    jobs.claimDue.mockResolvedValue([]);

    await expect(workerWith().runDue(NOW, AbortSignal.abort())).resolves.toBe(0);

    expect(jobs.claimDue).not.toHaveBeenCalled();
  });

  describe('timers', () => {
    beforeEach(() => {
      jest.useFakeTimers({ now: NOW });
      jobs.claimDue.mockResolvedValue([]);
      storage.listOlderThan.mockImplementation(() => pagesOf([]));
      jobs.enqueueOrphans.mockResolvedValue(0);
    });

    afterEach(async () => {
      await tasks.beforeApplicationShutdown();
      jest.useRealTimers();
    });

    it('are not started when disabled', () => {
      workerWith(false).onApplicationBootstrap();

      expect(start).not.toHaveBeenCalled();
      expect(scheduler.getIntervals()).toEqual([]);
    });

    it('starts two tasks, each under its name and with its interval', () => {
      workerWith(true).onApplicationBootstrap();

      expect(
        start.mock.calls.map(([task]) => [task.name, task.intervalMs, task.hungAfterMs]),
      ).toEqual([
        [CLEANUP_INTERVAL_NAME, 1000, 5 * 60_000],
        [ORPHAN_SCAN_INTERVAL_NAME, 60000, 5 * 60_000],
      ]);
      expect(scheduler.getIntervals()).toEqual([CLEANUP_INTERVAL_NAME, ORPHAN_SCAN_INTERVAL_NAME]);
      expect(scheduler.getTimeouts()).toEqual([]);
    });

    it('a failed run of each task is logged with its code, without the message', async () => {
      jobs.claimDue.mockRejectedValue(
        Object.assign(new Error('private'), { code: 'ECONNREFUSED' }),
      );
      storage.listOlderThan.mockImplementation(() =>
        pagesOf([], new PhotoStorageUnavailableError('EIO')),
      );
      workerWith(true).onApplicationBootstrap();

      await jest.advanceTimersByTimeAsync(60000);

      expect(audit.tickFailed.mock.calls).toContainEqual(['cleanup', 'ECONNREFUSED']);
      expect(audit.tickFailed.mock.calls).toContainEqual(['orphan_scan', 'EIO']);
      expect(JSON.stringify(audit.tickFailed.mock.calls)).not.toContain('private');
    });
  });
});
