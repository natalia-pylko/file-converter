import { Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

import type { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import { AccountChallenges } from '@/modules/auth/account-challenges';
import { EmailConfirmationsService } from '@/modules/auth/registration/email-confirmation/email-confirmations.service';
import { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';
import { UserAccessRevoker } from '@/modules/rbac/policy/user-access.revoker';

import { EmailChangeChallengeRevoker } from '../email-change/challenge/email-change-challenge.revoker';
import { UserStatus } from '../user-status.enum';
import { UserNotFoundException } from '../users.exceptions';
import { UsersService } from '../users.service';
import { DeletionChallengeRevoker } from './challenge/deletion-challenge.revoker';
import { DeletionAcceptance } from './deletion-acceptance';
import { DeletionAudit } from './deletion.audit';
import {
  DeletionInconsistentException,
  DeletionNotFoundException,
  DeletionNotReadyException,
  DeletionUnavailableException,
  IdempotencyKeyConflictException,
} from './deletion.exceptions';
import { DeletionJobStatus } from './job/deletion-job-status.enum';
import { DeletionJobsRepository } from './job/deletion-jobs.repository';
import { UserDeletionService } from './user-deletion.service';

// Unit tests have no transactional context; the real rollback and locks are proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

describe('UserDeletionService.acceptByAdmin', () => {
  const target = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const jobId = 'a'.repeat(32);
  const oldJobId = 'b'.repeat(32);

  const calls: string[] = [];
  const step = (name: string) => jest.fn(() => Promise.resolve(void calls.push(name)));

  const users = {
    findStatusById: jest.fn(),
    findStatusByIdWithLock: jest.fn(),
    markDeleting: jest.fn(),
  };
  const confirmations = { findByUserIdWithLock: jest.fn() };
  const access = { lockPolicy: jest.fn(), revokeAllRoles: jest.fn() };
  const accountChallenges = { revokeAll: jest.fn() };
  const emailChanges = { revokeForInactiveUser: jest.fn() };
  const deletionChallenges = { revokeForExistingJob: jest.fn() };
  const jobs = {
    findById: jest.fn(),
    findByUserId: jest.fn(),
    findByIdAndUserId: jest.fn(),
    findByUserIdWithLock: jest.fn(),
    create: jest.fn(),
    requeueFailed: jest.fn(),
  };
  const coverage = { tablesWithoutEraser: jest.fn() };
  const service = new UserDeletionService(
    users as unknown as UsersService,
    // The real one: the order of locks and writes is what these tests are about.
    new DeletionAcceptance(
      users as unknown as UsersService,
      confirmations as unknown as EmailConfirmationsService,
      access as unknown as UserAccessRevoker,
      accountChallenges as unknown as AccountChallenges,
      emailChanges as unknown as EmailChangeChallengeRevoker,
      deletionChallenges as unknown as DeletionChallengeRevoker,
      jobs as unknown as DeletionJobsRepository,
    ),
    jobs as unknown as DeletionJobsRepository,
    new DeletionAudit(
      new DatabaseOutageCheck({
        get: (key: string) => (key === 'POSTGRES_HOST' ? 'db.local' : 5432),
      } as unknown as ConfigService),
    ),
    coverage as unknown as UserDataCoverageCheck,
  );
  let logged: unknown[];

  const userIs = (status: UserStatus) =>
    users.findStatusByIdWithLock.mockImplementation(async () => {
      await step('lockUser')();
      return { id: target, status };
    });
  const jobIs = (status: DeletionJobStatus) =>
    jobs.findByUserIdWithLock.mockResolvedValue({ id: oldJobId, userId: target, status });
  const events = () => logged.map((entry) => (entry as { event: string }).event);
  const nothingWritten = () => {
    for (const write of [
      users.markDeleting,
      access.revokeAllRoles,
      accountChallenges.revokeAll,
      emailChanges.revokeForInactiveUser,
      deletionChallenges.revokeForExistingJob,
      jobs.create,
      jobs.requeueFailed,
    ]) {
      expect(write).not.toHaveBeenCalled();
    }
  };

  beforeEach(() => {
    jest.resetAllMocks();
    calls.length = 0;
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((entry) => void logged.push(entry));
    }
    confirmations.findByUserIdWithLock.mockImplementation(step('lockConfirmation'));
    access.lockPolicy.mockImplementation(step('lockPolicy'));
    access.revokeAllRoles.mockImplementation(step('revokeRoles'));
    users.markDeleting.mockImplementation(step('markDeleting'));
    accountChallenges.revokeAll.mockImplementation(step('revokeAccountChallenges'));
    emailChanges.revokeForInactiveUser.mockImplementation(step('revokeEmailChange'));
    deletionChallenges.revokeForExistingJob.mockImplementation(step('revokeDeletionCode'));
    jobs.create.mockImplementation(step('createJob'));
    jobs.findById.mockResolvedValue(null);
    jobs.findByUserIdWithLock.mockResolvedValue(null);
    coverage.tablesWithoutEraser.mockReturnValue([]);
    userIs(UserStatus.Active);
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([UserStatus.Pending, UserStatus.Active, UserStatus.Blocked])(
    '%s: locks first, then takes the access away and queues the job under the key',
    async (status) => {
      userIs(status);

      const result = await service.acceptByAdmin(target, jobId);

      expect(result).toEqual({ jobId, status: 'queued' });
      expect(calls).toEqual([
        'lockConfirmation',
        'lockPolicy',
        'lockUser',
        'revokeRoles',
        'markDeleting',
        'revokeAccountChallenges',
        'revokeEmailChange',
        'revokeDeletionCode',
        'createJob',
      ]);
      expect(jobs.create).toHaveBeenCalledWith(
        jobId,
        target,
        expect.stringMatching(/^deleted\.[0-9a-f]{32}@example\.invalid$/),
        expect.any(Date),
      );
      expect(events()).toEqual(['users_deletion_accepted']);
      expect(JSON.stringify(logged)).not.toContain(target);
      expect(JSON.stringify(logged)).not.toContain(jobId);
      expect(JSON.stringify(logged)).not.toContain('@');
    },
  );

  it('user data without an eraser → 503 before any lock or write, no table names in the log', async () => {
    coverage.tablesWithoutEraser.mockReturnValue(['secret_table']);

    await expect(service.acceptByAdmin(target, jobId)).rejects.toThrow(DeletionNotReadyException);

    expect(calls).toEqual([]);
    nothingWritten();
    expect(events()).toEqual(['users_deletion_not_ready']);
    expect(JSON.stringify(logged)).not.toContain('secret_table');
    expect(JSON.stringify(logged)).not.toContain(target);
  });

  it('a key of another target → 409 before the policy lock, nothing written', async () => {
    jobs.findById.mockResolvedValue({ id: jobId, userId: 'someone-else' });

    await expect(service.acceptByAdmin(target, jobId)).rejects.toThrow(
      IdempotencyKeyConflictException,
    );

    expect(access.lockPolicy).not.toHaveBeenCalled();
    nothingWritten();
    expect(events()).toEqual(['users_deletion_rejected']);
  });

  it('a missing user → 404, nothing written', async () => {
    users.findStatusByIdWithLock.mockResolvedValue(null);

    await expect(service.acceptByAdmin(target, jobId)).rejects.toThrow(UserNotFoundException);

    nothingWritten();
  });

  it.each([DeletionJobStatus.Queued, DeletionJobStatus.Running, DeletionJobStatus.Succeeded])(
    'an existing %s job is returned as it is, nothing written',
    async (status) => {
      userIs(UserStatus.Deleting);
      jobIs(status);

      expect(await service.acceptByAdmin(target, jobId)).toEqual({ jobId: oldJobId, status });

      nothingWritten();
    },
  );

  it('a failed job is queued again under its old id', async () => {
    userIs(UserStatus.Deleting);
    jobIs(DeletionJobStatus.Failed);

    const result = await service.acceptByAdmin(target, jobId);

    expect(result).toEqual({ jobId: oldJobId, status: 'queued' });
    expect(jobs.requeueFailed).toHaveBeenCalledWith(oldJobId, expect.any(Date));
    expect(jobs.create).not.toHaveBeenCalled();
    expect(access.revokeAllRoles).not.toHaveBeenCalled();
  });

  it.each([UserStatus.Deleting, UserStatus.Deleted])(
    '%s without a job → 503 and the inconsistency event, nothing written',
    async (status) => {
      userIs(status);

      await expect(service.acceptByAdmin(target, jobId)).rejects.toThrow(
        DeletionInconsistentException,
      );

      nothingWritten();
      expect(events()).toEqual(['users_deletion_inconsistent']);
    },
  );

  it('the last manager → the exception passes through, no job, no accepted event', async () => {
    access.revokeAllRoles.mockRejectedValue(new LastRbacManagerException());

    await expect(service.acceptByAdmin(target, jobId)).rejects.toThrow(LastRbacManagerException);

    expect(jobs.create).not.toHaveBeenCalled();
    expect(events()).toEqual(['users_deletion_rejected']);
  });

  const violation = (constraint: string) =>
    new QueryFailedError(
      'INSERT',
      [],
      Object.assign(new Error('dup'), { code: '23505', constraint }),
    );

  it('a lost race for the key (pk_deletion_jobs) → 409', async () => {
    jobs.create.mockRejectedValue(violation('pk_deletion_jobs'));

    await expect(service.acceptByAdmin(target, jobId)).rejects.toThrow(
      IdempotencyKeyConflictException,
    );
    expect(logged).toEqual([
      expect.objectContaining({ event: 'users_deletion_rejected', result: 'key_conflict' }),
    ]);
  });

  it('another unique violation is not a key conflict: 503 with the cause', async () => {
    const error = violation('uq_deletion_jobs_tombstone_email');
    jobs.create.mockRejectedValue(error);

    await expect(service.acceptByAdmin(target, jobId)).rejects.toMatchObject({
      status: 503,
      cause: error,
    });
    expect(events()).toEqual(['users_deletion_failed']);
  });

  it('an unexpected error → 503 and a log line with the code only, no SQL, ids or message', async () => {
    const error = new QueryFailedError(
      `DELETE FROM user_roles WHERE user_id = '${target}'`,
      [target],
      Object.assign(new Error(`deadlock on ${target}`), { code: '40P01' }),
    );
    access.revokeAllRoles.mockRejectedValue(error);

    const failure = await service.acceptByAdmin(target, jobId).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(DeletionUnavailableException);
    expect((failure as DeletionUnavailableException).cause).toBe(error);
    expect((failure as DeletionUnavailableException).getResponse()).toEqual({
      statusCode: 503,
      error: 'Service Unavailable',
      message: 'Service temporarily unavailable',
    });
    expect(logged).toEqual([
      expect.objectContaining({
        event: 'users_deletion_failed',
        errorName: 'QueryFailedError',
        errorCode: '40P01',
      }),
    ]);
    expect(JSON.stringify(logged)).not.toContain(target);
    expect(JSON.stringify(logged)).not.toContain('user_roles');
  });

  it.each<[string, Error]>([
    ['TypeError', new TypeError(`cannot read ${target}\n    at ${target}`)],
    [
      'QueryFailedError',
      new QueryFailedError(
        'UPDATE users',
        [],
        new Error(`SELECT * FROM users WHERE id = '${target}'`),
      ),
    ],
  ])('%s: the log has the stack frames, no id and no SQL', async (name, error) => {
    access.revokeAllRoles.mockRejectedValue(error);
    const written = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(service.acceptByAdmin(target, jobId)).rejects.toThrow(
      DeletionUnavailableException,
    );

    const [[event, stack]] = written.mock.calls as unknown as [object, string][];
    expect(event).toMatchObject({ category: 'unexpected', errorName: name });
    expect(stack).toMatch(new RegExp(`^${name}\n\\s+at .+:\\d+:\\d+`));
    const text = JSON.stringify(written.mock.calls);
    expect(text).not.toContain(target);
    expect(text).not.toContain('SELECT');
  });

  it('a lost connection without a code → category database_unavailable', async () => {
    access.revokeAllRoles.mockRejectedValue(new Error('Connection terminated unexpectedly'));

    await expect(service.acceptByAdmin(target, jobId)).rejects.toThrow(
      DeletionUnavailableException,
    );

    expect(logged).toEqual([expect.objectContaining({ category: 'database_unavailable' })]);
  });

  it('a non-UUID id → 404 without asking the database for that user', async () => {
    await expect(service.acceptByAdmin('abc', jobId)).rejects.toThrow(UserNotFoundException);

    expect(confirmations.findByUserIdWithLock).not.toHaveBeenCalled();
    expect(users.findStatusByIdWithLock).not.toHaveBeenCalled();
    nothingWritten();
  });

  describe('deletion status', () => {
    const createdAt = new Date('2026-01-01T10:00:00Z');
    const updatedAt = new Date('2026-01-01T10:05:00Z');
    const row = {
      id: jobId,
      userId: target,
      status: DeletionJobStatus.Failed,
      createdAt,
      updatedAt,
      finishedAt: null,
      attempts: 5,
      lastErrorCode: 'storage_down',
      tombstoneEmail: 'deleted.x@example.invalid',
      leaseUntil: null,
      nextAttemptAt: null,
    };
    const view = { jobId, status: 'failed', createdAt, updatedAt, finishedAt: null };

    it('by receipt: looks up id AND user id, answers with exactly the five fields', async () => {
      jobs.findByIdAndUserId.mockResolvedValue(row);

      expect(await service.statusByReceipt(target, jobId)).toStrictEqual(view);
      expect(jobs.findByIdAndUserId).toHaveBeenCalledWith(jobId, target);
    });

    it('by receipt: no such pair → 404 without looking at the user', async () => {
      jobs.findByIdAndUserId.mockResolvedValue(null);

      await expect(service.statusByReceipt(target, jobId)).rejects.toThrow(
        DeletionNotFoundException,
      );
      expect(users.findStatusById).not.toHaveBeenCalled();
    });

    it('by receipt: a non-UUID user id → 404 without a query', async () => {
      await expect(service.statusByReceipt('abc', jobId)).rejects.toThrow(
        DeletionNotFoundException,
      );
      expect(jobs.findByIdAndUserId).not.toHaveBeenCalled();
    });

    it('by user: the job of that user, the same five fields', async () => {
      jobs.findByUserId.mockResolvedValue(row);

      expect(await service.statusByUser(target)).toStrictEqual(view);
      expect(jobs.findByUserId).toHaveBeenCalledWith(target);
    });

    it.each([UserStatus.Pending, UserStatus.Active, UserStatus.Blocked])(
      'by user: %s without a job → 404',
      async (status) => {
        users.findStatusById.mockResolvedValue({ id: target, status });
        jobs.findByUserId.mockResolvedValue(null);

        await expect(service.statusByUser(target)).rejects.toThrow(DeletionNotFoundException);
      },
    );

    it('by user: a missing user → 404, a non-UUID without a query', async () => {
      users.findStatusById.mockResolvedValue(null);
      jobs.findByUserId.mockResolvedValue(null);

      await expect(service.statusByUser(target)).rejects.toThrow(DeletionNotFoundException);
      users.findStatusById.mockClear();
      await expect(service.statusByUser('abc')).rejects.toThrow(DeletionNotFoundException);
      expect(users.findStatusById).not.toHaveBeenCalled();
    });

    it.each<[string, () => jest.Mock, () => Promise<unknown>]>([
      ['by receipt', () => jobs.findByIdAndUserId, () => service.statusByReceipt(target, jobId)],
      ['by user', () => users.findStatusById, () => service.statusByUser(target)],
    ])('%s: an unexpected error → 503 and a safe log line', async (_name, lookup, read) => {
      const error = new QueryFailedError(
        'SELECT',
        [jobId, target],
        Object.assign(new Error(`permission denied for ${target}`), { code: '42501' }),
      );
      lookup().mockRejectedValue(error);

      const failure = await read().catch((e: unknown) => e);

      expect(failure).toBeInstanceOf(DeletionUnavailableException);
      expect((failure as DeletionUnavailableException).cause).toBe(error);
      expect(logged).toEqual([
        expect.objectContaining({
          event: 'users_deletion_status_failed',
          message: 'User deletion status lookup failed',
          errorName: 'QueryFailedError',
          errorCode: '42501',
        }),
      ]);
      expect(JSON.stringify(logged)).not.toContain(target);
      expect(JSON.stringify(logged)).not.toContain(jobId);
    });

    it.each([UserStatus.Deleting, UserStatus.Deleted])(
      'by user: %s without a job → 503 and the inconsistency event',
      async (status) => {
        users.findStatusById.mockResolvedValue({ id: target, status });
        jobs.findByUserId.mockResolvedValue(null);

        await expect(service.statusByUser(target)).rejects.toThrow(DeletionInconsistentException);
        expect(events()).toEqual(['users_deletion_inconsistent']);
      },
    );
  });
});
