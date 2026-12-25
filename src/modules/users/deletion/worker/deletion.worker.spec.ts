import { Logger } from '@nestjs/common';
import type { SchedulerRegistry } from '@nestjs/schedule';

import type { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import type { UserDataEraser } from '@/core/erasure/erasure.types';
import type { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import { UserDataErasers } from '@/core/erasure/user-data-erasers';

import { DeletionAudit } from '../deletion.audit';
import { DeletionJobStatus } from '../job/deletion-job-status.enum';
import type { DeletionJobsRepository } from '../job/deletion-jobs.repository';
import type { UserAnonymizer } from '../user-anonymizer';
import type { DeletionWorkerSettings } from './deletion-worker.settings';
import { DeletionWorker } from './deletion.worker';

describe('DeletionWorker', () => {
  const NOW = new Date('2026-06-01T12:00:00Z');
  const LEASE = new Date('2026-06-01T12:05:00Z');
  const RETRY_AT = new Date('2026-06-01T12:01:00Z');
  const USER_ID = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const JOB_ID = 'a'.repeat(32);

  const jobs = {
    failExhausted: jest.fn(),
    claimNext: jest.fn(),
    findById: jest.fn(),
    scheduleRetry: jest.fn(),
    markFailed: jest.fn(),
  };
  const anonymizer = { finalize: jest.fn() };
  const coverage = { problems: jest.fn<string[], []>() };
  const scheduler = { addInterval: jest.fn(), doesExist: jest.fn(), deleteInterval: jest.fn() };
  const config = { get: () => 'db' } as unknown as ConfigService;
  let calls: string[];
  let logged: unknown[];

  const claimed = (attempts = 1, id = JOB_ID) => ({
    id,
    userId: USER_ID,
    attempts,
    leaseUntil: LEASE,
  });
  const eraser = (name: string, erase = jest.fn()) => {
    erase.mockImplementation(() => {
      calls.push(name);
      return Promise.resolve({ status: 'succeeded' });
    });
    return { name, tables: [], eraseUserData: erase };
  };
  const workerWith = (erasers: UserDataEraser[], enabled = false) => {
    const registry = new UserDataErasers();
    for (const item of erasers) registry.register(item);
    return new DeletionWorker(
      jobs as unknown as DeletionJobsRepository,
      registry,
      anonymizer as unknown as UserAnonymizer,
      { enabled, intervalMs: 1000, leaseMs: 300_000 } as DeletionWorkerSettings,
      scheduler as unknown as SchedulerRegistry,
      new DeletionAudit(new DatabaseOutageCheck(config)),
      coverage as unknown as UserDataCoverageCheck,
    );
  };
  const queue = (...claims: ReturnType<typeof claimed>[]) => {
    for (const claim of claims) jobs.claimNext.mockResolvedValueOnce(claim);
  };
  const events = () => JSON.stringify(logged);

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    jest.useFakeTimers({ now: NOW });
    calls = [];
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      });
    }
    coverage.problems.mockReturnValue([]);
    jobs.failExhausted.mockResolvedValue(0);
    jobs.claimNext.mockResolvedValue(null);
    jobs.findById.mockResolvedValue({ status: DeletionJobStatus.Running, leaseUntil: LEASE });
    jobs.scheduleRetry.mockResolvedValue(true);
    jobs.markFailed.mockResolvedValue(true);
    anonymizer.finalize.mockImplementation(() => {
      calls.push('finalize');
      return Promise.resolve('done');
    });
  });

  afterEach(() => jest.useRealTimers());

  it('runs every eraser in order, then finalize with its own lease', async () => {
    queue(claimed());
    const first = eraser('first');

    await expect(workerWith([first, eraser('second')]).runDue(NOW)).resolves.toBe(1);

    expect(calls).toEqual(['first', 'second', 'finalize']);
    expect(first.eraseUserData).toHaveBeenCalledWith(USER_ID, JOB_ID);
    expect(anonymizer.finalize).toHaveBeenCalledWith(JOB_ID, LEASE);
    expect(jobs.claimNext).toHaveBeenCalledWith(NOW, LEASE);
    expect(events()).toContain('users_deletion_job_succeeded');
  });

  it('logs a claim with the attempt number and no ids, before the job runs', async () => {
    queue(claimed(3));

    await workerWith([]).runDue(NOW);

    expect(logged[0]).toEqual([
      {
        message: 'User deletion job claimed (attempt 3)',
        event: 'users_deletion_job_claimed',
        operation: 'deletion_job',
        result: 'claimed',
        attempt: 3,
      },
    ]);
    expect(events().match(/users_deletion_job_claimed/g)).toHaveLength(1);
    expect(events()).not.toContain(USER_ID);
    expect(events()).not.toContain(JOB_ID);
  });

  it('nothing to claim: no claim is logged', async () => {
    await workerWith([]).runDue(NOW);

    expect(events()).not.toContain('users_deletion_job_claimed');
  });

  it('closes exhausted jobs before claiming', async () => {
    jobs.failExhausted.mockResolvedValue(1);

    await workerWith([]).runDue(NOW);

    expect(jobs.failExhausted).toHaveBeenCalledWith(NOW);
    expect(events()).toContain('users_deletion_job_exhausted');
  });

  it('takes at most 20 jobs in a tick', async () => {
    jobs.claimNext.mockResolvedValue(claimed());

    await expect(workerWith([]).runDue(NOW)).resolves.toBe(20);
  });

  it.each([1, 4])('retryable failure on attempt %i: retry in a minute', async (attempts) => {
    queue(claimed(attempts));
    const bad = eraser('bad');
    bad.eraseUserData.mockResolvedValue({ status: 'retryable_failure', code: 'storage_down' });
    const next = eraser('next');

    await workerWith([bad, next]).runDue(NOW);

    expect(jobs.scheduleRetry).toHaveBeenCalledWith(JOB_ID, LEASE, 'storage_down', RETRY_AT);
    expect(jobs.markFailed).not.toHaveBeenCalled();
    expect(next.eraseUserData).not.toHaveBeenCalled();
    expect(anonymizer.finalize).not.toHaveBeenCalled();
    expect(events()).toContain('users_deletion_job_retry');
  });

  it.each([
    ['the 5th retryable failure', 5, 'retryable_failure'],
    ['a permanent failure', 1, 'permanent_failure'],
  ])('%s: the job is failed for good', async (_case, attempts, status) => {
    queue(claimed(attempts));
    const bad = eraser('bad');
    bad.eraseUserData.mockResolvedValue({ status, code: 'nope' });

    await workerWith([bad]).runDue(NOW);

    expect(jobs.markFailed).toHaveBeenCalledWith(JOB_ID, LEASE, 'nope');
    expect(jobs.scheduleRetry).not.toHaveBeenCalled();
    expect(anonymizer.finalize).not.toHaveBeenCalled();
    expect(events()).toContain('users_deletion_job_failed');
  });

  it.each(['eraser', 'finalize'])(
    'an exception of %s: a retry with a safe code, the message never leaves',
    async (where) => {
      queue(claimed());
      const only = eraser('only');
      const secret = new TypeError(`boom ${USER_ID} a@example.com`);
      if (where === 'eraser') only.eraseUserData.mockRejectedValue(secret);
      else anonymizer.finalize.mockRejectedValue(secret);

      await workerWith([only]).runDue(NOW);

      expect(jobs.scheduleRetry).toHaveBeenCalledWith(JOB_ID, LEASE, 'unexpected_error', RETRY_AT);
      expect(events()).toContain('TypeError');
      expect(events()).not.toContain(USER_ID);
      expect(events()).not.toContain('a@example.com');
      expect(events()).not.toContain(JOB_ID);
    },
  );

  it('finalize finds a photo: a temporary failure', async () => {
    queue(claimed());
    anonymizer.finalize.mockResolvedValue('photo_present');

    await workerWith([]).runDue(NOW);

    expect(jobs.scheduleRetry).toHaveBeenCalledWith(JOB_ID, LEASE, 'photo_present', RETRY_AT);
  });

  it('finalize says already_done: success', async () => {
    queue(claimed());
    anonymizer.finalize.mockResolvedValue('already_done');

    await workerWith([]).runDue(NOW);

    expect(events()).toContain('users_deletion_job_succeeded');
    expect(jobs.scheduleRetry).not.toHaveBeenCalled();
  });

  it('finalize says lease_lost: nothing is written', async () => {
    queue(claimed());
    anonymizer.finalize.mockResolvedValue('lease_lost');

    await workerWith([]).runDue(NOW);

    expect(jobs.scheduleRetry).not.toHaveBeenCalled();
    expect(jobs.markFailed).not.toHaveBeenCalled();
    expect(events()).toContain('users_deletion_job_lease_lost');
    expect(events()).not.toContain('users_deletion_job_succeeded');
  });

  it('a lease taken over between two erasers: the next one does not run', async () => {
    queue(claimed());
    jobs.findById
      .mockResolvedValueOnce({ status: DeletionJobStatus.Running, leaseUntil: LEASE })
      .mockResolvedValue({
        status: DeletionJobStatus.Running,
        leaseUntil: new Date(LEASE.getTime() + 1),
      });

    await workerWith([eraser('first'), eraser('second')]).runDue(NOW);

    expect(calls).toEqual(['first']);
    expect(jobs.scheduleRetry).not.toHaveBeenCalled();
    expect(events()).toContain('users_deletion_job_lease_lost');
  });

  it('a write the worker no longer owns is not reported as a retry', async () => {
    queue(claimed());
    jobs.scheduleRetry.mockResolvedValue(false);
    anonymizer.finalize.mockResolvedValue('photo_present');

    await workerWith([]).runDue(NOW);

    expect(events()).toContain('users_deletion_job_lease_lost');
    expect(events()).not.toContain('users_deletion_job_retry');
  });

  it('one bad job does not stop the next, even when its status cannot be saved', async () => {
    const otherId = 'b'.repeat(32);
    queue(claimed(), claimed(1, otherId));
    jobs.scheduleRetry.mockRejectedValue(new Error('db blip'));
    anonymizer.finalize.mockRejectedValueOnce(new Error('boom'));

    await expect(workerWith([]).runDue(NOW)).resolves.toBe(2);

    expect(anonymizer.finalize).toHaveBeenLastCalledWith(otherId, LEASE);
    expect(events()).toContain('users_deletion_job_status_not_saved');
    expect(events()).toContain('users_deletion_job_succeeded');
  });

  it('a later claim in the same tick gets a lease from its own time', async () => {
    queue(claimed(), claimed());
    anonymizer.finalize.mockImplementation(() => {
      jest.setSystemTime(Date.now() + 100_000);
      return Promise.resolve('done');
    });

    await workerWith([]).runDue(NOW);

    expect(jobs.claimNext.mock.calls[1]).toEqual([
      new Date(NOW.getTime() + 100_000),
      new Date(LEASE.getTime() + 100_000),
    ]);
  });

  it('user data without an eraser: nothing is claimed or failed, logged once', async () => {
    coverage.problems.mockReturnValue(['conversions']);
    queue(claimed());
    const worker = workerWith([]);

    await expect(worker.runDue(NOW)).resolves.toBe(0);
    await expect(worker.runDue(NOW)).resolves.toBe(0);

    expect(jobs.claimNext).not.toHaveBeenCalled();
    expect(jobs.failExhausted).not.toHaveBeenCalled();
    expect(events().match(/users_deletion_worker_not_ready/g)).toHaveLength(1);
  });

  describe('timer and shutdown', () => {
    const intervals: NodeJS.Timeout[] = [];
    beforeEach(() => {
      scheduler.addInterval.mockImplementation((_name, timer: NodeJS.Timeout) => {
        intervals.push(timer);
      });
      scheduler.doesExist.mockReturnValue(true);
      scheduler.deleteInterval.mockImplementation(() => intervals.splice(0).forEach(clearInterval));
    });
    afterEach(() => intervals.splice(0).forEach(clearInterval));

    /** A finalize that runs until `finish` is called. */
    const slowFinalize = () => {
      let finish: () => void = () => undefined;
      anonymizer.finalize.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = () => resolve('done');
          }),
      );
      return () => finish();
    };

    it('no timer when disabled', () => {
      workerWith([]).onApplicationBootstrap();

      expect(scheduler.addInterval).not.toHaveBeenCalled();
    });

    it('ticks never overlap; a failed tick is logged and the next one runs', async () => {
      jobs.failExhausted.mockRejectedValueOnce(new Error('db down'));
      queue(claimed());
      const finish = slowFinalize();
      workerWith([], true).onApplicationBootstrap();

      await jest.advanceTimersByTimeAsync(1000);
      expect(events()).toContain('users_deletion_tick_failed');
      await jest.advanceTimersByTimeAsync(3000);
      expect(jobs.failExhausted).toHaveBeenCalledTimes(2);

      finish();
      await jest.advanceTimersByTimeAsync(1000);
      expect(jobs.failExhausted).toHaveBeenCalledTimes(3);
    });

    it('shutdown stops the timer, waits for the running job and claims no more', async () => {
      queue(claimed(), claimed());
      const finish = slowFinalize();
      const worker = workerWith([], true);
      worker.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(1000);
      let stopped = false;

      const shutdown = worker.beforeApplicationShutdown().then(() => {
        stopped = true;
      });
      await jest.advanceTimersByTimeAsync(5000);
      expect(stopped).toBe(false);

      finish();
      await shutdown;
      expect(jobs.claimNext).toHaveBeenCalledTimes(1);
      expect(jobs.failExhausted).toHaveBeenCalledTimes(1);
      expect(events()).not.toContain('users_deletion_shutdown_timeout');
      // Neither the interval nor the shutdown timeout is left behind.
      expect(jest.getTimerCount()).toBe(0);
    });

    it('shutdown gives up on a hung tick after 8 seconds', async () => {
      queue(claimed());
      slowFinalize();
      const worker = workerWith([], true);
      worker.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(1000);
      let stopped = false;

      void worker.beforeApplicationShutdown().then(() => {
        stopped = true;
      });
      await jest.advanceTimersByTimeAsync(7999);
      expect(stopped).toBe(false);
      await jest.advanceTimersByTimeAsync(1);

      expect(stopped).toBe(true);
      expect(events()).toContain('users_deletion_shutdown_timeout');
      expect(events()).not.toContain(JOB_ID);
    });

    it('a tick running longer than the lease is reported once per hung tick', async () => {
      const hung = () => events().match(/users_deletion_tick_hung/g) ?? [];
      queue(claimed());
      const finish = slowFinalize();
      workerWith([], true).onApplicationBootstrap();

      // The tick starts at 1 s; at 301 s it is exactly one lease old.
      await jest.advanceTimersByTimeAsync(301_000);
      expect(hung()).toHaveLength(0);
      await jest.advanceTimersByTimeAsync(10_000);

      expect(hung()).toHaveLength(1);
      expect(jobs.failExhausted).toHaveBeenCalledTimes(1);

      finish();
      // Let the first tick end, or it would take the next job itself.
      await jest.advanceTimersByTimeAsync(0);
      queue(claimed());
      const finishSecond = slowFinalize();
      await jest.advanceTimersByTimeAsync(310_000);
      expect(hung()).toHaveLength(2);
      finishSecond();
    });
  });
});
