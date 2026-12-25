import { Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

import { BackgroundTasks } from '@/core/background/background-tasks';
import type { LoginChallengesRepository } from '@/modules/auth/login/confirmation/challenge/login-challenges.repository';
import type { DeletionChallengesRepository } from '@/modules/users/deletion/challenge/deletion-challenges.repository';
import type { EmailChangeChallengesRepository } from '@/modules/users/email-change/challenge/email-change-challenges.repository';

import { ChallengeRetentionAudit } from './challenge-retention.audit';
import {
  CHALLENGE_RETENTION_FIRST_RUN_DELAY_MS,
  CHALLENGE_RETENTION_TASK,
} from './challenge-retention.constants';
import type { ChallengeRetentionSettings } from './challenge-retention.settings';
import { ChallengeRetentionWorker } from './challenge-retention.worker';

describe('ChallengeRetentionWorker', () => {
  const NOW = new Date('2026-06-01T12:00:00Z');
  const CUTOFF = new Date('2026-05-02T12:00:00Z');
  const INTERVAL_MS = 60_000;
  const login = { deleteSentBefore: jest.fn() };
  const emailChange = { deleteSentBefore: jest.fn() };
  const deletion = { deleteSentBefore: jest.fn() };
  let audit: ChallengeRetentionAudit;
  let tasks: BackgroundTasks;
  let scheduler: SchedulerRegistry;
  let logged: jest.SpyInstance;
  let errors: jest.SpyInstance;

  const workerWith = (enabled = true) =>
    new ChallengeRetentionWorker(
      login as unknown as LoginChallengesRepository,
      emailChange as unknown as EmailChangeChallengesRepository,
      deletion as unknown as DeletionChallengesRepository,
      { days: 30, enabled, intervalMs: INTERVAL_MS } as ChallengeRetentionSettings,
      tasks,
      audit,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: NOW });
    scheduler = new SchedulerRegistry();
    tasks = new BackgroundTasks(scheduler);
    audit = new ChallengeRetentionAudit();
    logged = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    for (const table of [login, emailChange, deletion]) table.deleteSentBefore.mockResolvedValue(0);
  });

  afterEach(async () => {
    await tasks.beforeApplicationShutdown();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('deletes in every table what was last sent more than 30 days ago', async () => {
    login.deleteSentBefore.mockResolvedValueOnce(2);
    emailChange.deleteSentBefore.mockResolvedValueOnce(1);
    deletion.deleteSentBefore.mockResolvedValueOnce(3);

    await expect(workerWith().runOnce(NOW)).resolves.toBe(6);

    for (const table of [login, emailChange, deletion]) {
      expect(table.deleteSentBefore.mock.calls).toEqual([[CUTOFF, 500]]);
    }
  });

  it('takes the next batch after a full one, at most 20 per table', async () => {
    login.deleteSentBefore.mockResolvedValueOnce(500).mockResolvedValueOnce(7);
    emailChange.deleteSentBefore.mockResolvedValue(500);

    await expect(workerWith().runOnce(NOW)).resolves.toBe(507 + 20 * 500);

    expect(login.deleteSentBefore).toHaveBeenCalledTimes(2);
    expect(emailChange.deleteSentBefore).toHaveBeenCalledTimes(20);
    expect(deletion.deleteSentBefore).toHaveBeenCalledTimes(1);
  });

  it('a failing table is logged by its code; the other tables are still cleaned', async () => {
    login.deleteSentBefore
      .mockResolvedValueOnce(500)
      .mockRejectedValueOnce(Object.assign(new Error('user@example.com'), { code: '57P01' }));
    deletion.deleteSentBefore.mockResolvedValueOnce(4);

    await expect(workerWith().runOnce(NOW)).resolves.toBe(504);

    expect(errors.mock.calls).toEqual([
      [
        expect.objectContaining({
          event: 'challenge_retention_failed',
          table: 'login_challenges',
          errorCode: '57P01',
        }),
      ],
    ]);
    // The error message holds an address: only its code may reach the log.
    expect(JSON.stringify(errors.mock.calls)).not.toContain('@');
    expect(logged.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      expect.objectContaining({ table: 'login_challenges', count: 500 }),
      expect.objectContaining({ table: 'deletion_challenges', count: 4 }),
    ]);
  });

  it('logs only the table and the count, never ids or addresses', async () => {
    emailChange.deleteSentBefore.mockResolvedValueOnce(3);

    await workerWith().runOnce(NOW);

    expect(logged.mock.calls).toEqual([
      [
        {
          message: 'Old attempts deleted from email_change_challenges (3)',
          event: 'challenge_retention_deleted',
          result: 'ok',
          table: 'email_change_challenges',
          count: 3,
          durationMs: expect.any(Number) as number,
        },
      ],
    ]);
  });

  it('aborted: the running batch ends, nothing more is taken', async () => {
    const stop = new AbortController();
    login.deleteSentBefore.mockImplementation(() => {
      stop.abort();
      return Promise.resolve(500);
    });

    await expect(workerWith().runOnce(NOW, stop.signal)).resolves.toBe(500);

    expect(login.deleteSentBefore).toHaveBeenCalledTimes(1);
    expect(emailChange.deleteSentBefore).not.toHaveBeenCalled();
    expect(deletion.deleteSentBefore).not.toHaveBeenCalled();
  });

  it('starts the task with the configured interval and a first run soon after bootstrap', async () => {
    workerWith().onApplicationBootstrap();

    expect(scheduler.getIntervals()).toEqual([CHALLENGE_RETENTION_TASK]);
    await jest.advanceTimersByTimeAsync(CHALLENGE_RETENTION_FIRST_RUN_DELAY_MS);
    expect(login.deleteSentBefore).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(login.deleteSentBefore).toHaveBeenCalledTimes(2);
  });

  it('starts no timer when disabled', async () => {
    workerWith(false).onApplicationBootstrap();

    await jest.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(scheduler.getIntervals()).toEqual([]);
    expect(login.deleteSentBefore).not.toHaveBeenCalled();
  });
});
