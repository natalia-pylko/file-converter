import { Logger } from '@nestjs/common';
import type { SchedulerRegistry } from '@nestjs/schedule';

import type { PhotoStorage } from '../../common/photo-storage';
import { PhotoStorageUnavailableError } from '../../common/photo-storage.types';
import { CleanupJobReason } from './cleanup-job-reason.enum';
import { StorageCleanupAudit } from './storage-cleanup.audit';
import type { StorageCleanupJobsRepository } from './storage-cleanup-jobs.repository';
import type { StorageCleanupSettings } from './storage-cleanup.settings';
import type { ClaimedCleanupJob } from './storage-cleanup.types';
import { StorageCleanupWorker } from './storage-cleanup.worker';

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
  const scheduler = { addInterval: jest.fn(), doesExist: jest.fn(), deleteInterval: jest.fn() };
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
      scheduler as unknown as SchedulerRegistry,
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
      scheduler as unknown as SchedulerRegistry,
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

  it('orphans: keys older than one hour are queued', async () => {
    storage.listOlderThan.mockResolvedValue(['a', 'b']);
    jobs.enqueueOrphans.mockResolvedValue(2);

    await expect(workerWith().reconcileOrphans(NOW)).resolves.toBe(2);

    expect(storage.listOlderThan).toHaveBeenCalledWith(new Date('2026-06-01T11:00:00Z'));
    expect(jobs.enqueueOrphans).toHaveBeenCalledWith(['a', 'b'], NOW);
  });

  describe('timers', () => {
    afterEach(() => jest.useRealTimers());

    it('are not started when disabled', () => {
      workerWith(false).onApplicationBootstrap();

      expect(scheduler.addInterval).not.toHaveBeenCalled();
    });

    it('a tick does not start while the previous one runs, and its error is swallowed', async () => {
      jest.useFakeTimers();
      let finish: () => void = () => undefined;
      jobs.closeReferenced.mockReturnValue(
        new Promise<number>((resolve) => {
          finish = () => resolve(0);
        }),
      );
      jobs.claimDue.mockRejectedValue(new Error('db down'));
      workerWith(true).onApplicationBootstrap();

      jest.advanceTimersByTime(3000);
      expect(jobs.closeReferenced).toHaveBeenCalledTimes(1);

      finish();
      await jest.runOnlyPendingTimersAsync();
      expect(audit.tickFailed).toHaveBeenCalledWith('cleanup', 'Error');
      for (const [, timer] of scheduler.addInterval.mock.calls as [string, NodeJS.Timeout][]) {
        clearInterval(timer);
      }
    });
  });
});
