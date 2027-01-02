import { Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

import type { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import type { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';

import { UserStatus } from '../../user-status.enum';
import type { DeletionChallenge } from '../challenge/deletion-challenge.entity';
import type { DeletionChallengesRepository } from '../challenge/deletion-challenges.repository';
import { DeletionConsumedReason } from '../challenge/deletion-consumed-reason.enum';
import type { DeletionAcceptance } from '../deletion-acceptance';
import { DeletionAudit } from '../deletion.audit';
import {
  DeletionInconsistentException,
  DeletionNotReadyException,
  DeletionUnavailableException,
  IdempotencyKeyConflictException,
} from '../deletion.exceptions';
import { DeletionJobStatus } from '../job/deletion-job-status.enum';
import type { DeletionJobsRepository } from '../job/deletion-jobs.repository';
import type { DeletionSecretService } from './deletion-secret.service';
import { SelfDeletionAudit } from './self-deletion.audit';
import { SelfDeletionService } from './self-deletion.service';

// Unit tests have no transactional context; the real rollback and locks are proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

const userId = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
const challengeId = '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70';
const jobId = 'a'.repeat(32);
const otherJobId = 'b'.repeat(32);
const now = new Date('2026-12-22T12:00:00Z');
const secondsAgo = (seconds: number) => new Date(now.getTime() - seconds * 1000);
const right = { challengeId, code: '123456' };
const wrong = { challengeId, code: '000000' };
const linkSecret = 'A'.repeat(43);

describe('SelfDeletionService', () => {
  const calls: string[] = [];
  const step = (name: string) => () => Promise.resolve(void calls.push(name));
  const acceptance = { lockTarget: jest.fn(), assertKeyFree: jest.fn(), startDeletion: jest.fn() };
  const challenges = {
    findOwnWithLock: jest.fn(),
    consume: jest.fn(),
    incrementAttempts: jest.fn(),
  };
  const jobs = {
    findById: jest.fn(),
    findByIdAndUserId: jest.fn(),
    findByUserIdWithLock: jest.fn(),
  };
  const secrets = { matches: jest.fn() };
  const coverage = { tablesWithoutEraser: jest.fn() };
  const service = new SelfDeletionService(
    acceptance as unknown as DeletionAcceptance,
    challenges as unknown as DeletionChallengesRepository,
    jobs as unknown as DeletionJobsRepository,
    secrets as unknown as DeletionSecretService,
    new SelfDeletionAudit(),
    new DeletionAudit(
      new DatabaseOutageCheck({
        get: (key: string) => (key === 'POSTGRES_HOST' ? 'db.local' : 5432),
      } as unknown as ConfigService),
    ),
    coverage as unknown as UserDataCoverageCheck,
  );
  let logged: Record<string, unknown>[];

  const userIs = (status: UserStatus) =>
    acceptance.lockTarget.mockImplementation(async () => {
      await step('lockTarget')();
      return { id: userId, status, email: 'self@example.com' };
    });
  const challengeIs = (fields: Partial<DeletionChallenge> = {}) =>
    challenges.findOwnWithLock.mockImplementation(async () => {
      await step('lockChallenge')();
      return {
        id: challengeId,
        userId,
        method: ConfirmationMethod.Otp,
        secretHash: 'hash(123456)',
        attempts: 0,
        lastSentAt: secondsAgo(30),
        consumedAt: null,
        consumedReason: null,
        ...fields,
      };
    });
  const writes = () => calls.filter((call) => !/^(lock|key)/.test(call));

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
    calls.length = 0;
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((entry) => void logged.push(entry as Record<string, unknown>));
    }
    userIs(UserStatus.Active);
    challengeIs();
    acceptance.assertKeyFree.mockImplementation(step('keyFree'));
    acceptance.startDeletion.mockImplementation(step('startDeletion'));
    challenges.consume.mockImplementation((_id: string, reason: string) =>
      step(`consume:${reason}`)(),
    );
    challenges.incrementAttempts.mockImplementation(step('attempts+1'));
    jobs.findById.mockResolvedValue(null);
    jobs.findByIdAndUserId.mockResolvedValue(null);
    jobs.findByUserIdWithLock.mockResolvedValue(null);
    secrets.matches.mockImplementation(
      (secret: string, hash: string) => hash === `hash(${secret})`,
    );
    coverage.tablesWithoutEraser.mockReturnValue([]);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('findJobByKey', () => {
    it('an unknown key: null, nothing logged', async () => {
      await expect(service.findJobByKey(userId, jobId)).resolves.toBeNull();
      expect(logged).toEqual([]);
    });

    it.each(Object.values(DeletionJobStatus))(
      'this user’s %s job: its current status, nothing written',
      async (status) => {
        jobs.findById.mockResolvedValue({ id: jobId, userId, status });

        await expect(service.findJobByKey(userId, jobId)).resolves.toEqual({ jobId, status });

        expect(calls).toEqual([]);
        expect(logged).toEqual([
          expect.objectContaining({
            event: 'users_deletion_accepted',
            operation: 'self_deletion',
            result: 'already_accepted',
          }),
        ]);
      },
    );

    it('another user’s job: 409 and the conflict event', async () => {
      jobs.findById.mockResolvedValue({ id: jobId, userId: 'someone', status: 'queued' });

      await expect(service.findJobByKey(userId, jobId)).rejects.toThrow(
        IdempotencyKeyConflictException,
      );

      expect(logged).toEqual([
        expect.objectContaining({ operation: 'self_deletion', result: 'key_conflict' }),
      ]);
    });

    it('the database fails: 503 without SQL or the key in the log', async () => {
      jobs.findById.mockRejectedValue(new QueryFailedError('SELECT', [jobId], new Error(jobId)));

      await expect(service.findJobByKey(userId, jobId)).rejects.toThrow(
        DeletionUnavailableException,
      );

      expect(JSON.stringify(logged)).not.toContain(jobId);
    });
  });

  describe('confirmDeletion', () => {
    it('the right code: locks, then closes the challenge and begins the deletion', async () => {
      await expect(service.confirmDeletion(userId, jobId, right)).resolves.toEqual({
        jobId,
        status: 'queued',
      });

      expect(calls).toEqual([
        'lockTarget',
        'keyFree',
        'lockChallenge',
        'consume:confirmed',
        'startDeletion',
      ]);
      expect(acceptance.startDeletion).toHaveBeenCalledWith(userId, jobId, now);
      expect(logged).toEqual([
        expect.objectContaining({ operation: 'self_deletion', result: 'accepted' }),
      ]);
      for (const secret of [userId, jobId, challengeId, '123456', '@']) {
        expect(JSON.stringify(logged)).not.toContain(secret);
      }
    });

    it('the right link', async () => {
      challengeIs({ method: ConfirmationMethod.MagicLink, secretHash: `hash(${linkSecret})` });

      await service.confirmDeletion(userId, jobId, { token: `${challengeId}.${linkSecret}` });

      expect(challenges.findOwnWithLock).toHaveBeenCalledWith(challengeId, userId);
      expect(writes()).toEqual(['consume:confirmed', 'startDeletion']);
    });

    it('user data without an eraser: 503 before any lock', async () => {
      coverage.tablesWithoutEraser.mockReturnValue(['secret_table']);

      await expect(service.confirmDeletion(userId, jobId, right)).rejects.toThrow(
        DeletionNotReadyException,
      );

      expect(calls).toEqual([]);
    });

    it('unknown or someone else’s challenge: 400', async () => {
      challenges.findOwnWithLock.mockResolvedValue(null);

      await expect(service.confirmDeletion(userId, jobId, right)).rejects.toMatchObject({
        status: 400,
      });

      expect(writes()).toEqual([]);
    });

    it.each<[string, Partial<DeletionChallenge>, number]>([
      ['replaced', { consumedReason: DeletionConsumedReason.Replaced }, 400],
      ['email_changed', { consumedReason: DeletionConsumedReason.EmailChanged }, 400],
      ['user_inactive', { consumedReason: DeletionConsumedReason.UserInactive }, 400],
      ['exhausted', { consumedReason: DeletionConsumedReason.AttemptsExhausted }, 429],
      ['expired', { lastSentAt: secondsAgo(600) }, 400],
      ['of another method', { method: ConfirmationMethod.MagicLink }, 400],
    ])(
      'a challenge that is %s: refused even with a wrong code, attempts stay',
      async (_n, fields, status) => {
        challengeIs(fields);

        await expect(service.confirmDeletion(userId, jobId, wrong)).rejects.toMatchObject({
          status,
        });

        expect(writes()).toEqual([]);
      },
    );

    it('the user is no longer active: 401, the challenge is closed, the secret is not compared', async () => {
      userIs(UserStatus.Blocked);

      await expect(service.confirmDeletion(userId, jobId, right)).rejects.toMatchObject({
        status: 401,
      });

      expect(writes()).toEqual(['consume:user_inactive']);
      expect(secrets.matches).not.toHaveBeenCalled();
    });

    it('a wrong code: 400 and one more attempt', async () => {
      challengeIs({ attempts: 3 });

      await expect(service.confirmDeletion(userId, jobId, wrong)).rejects.toMatchObject({
        status: 400,
      });

      expect(writes()).toEqual(['attempts+1']);
      expect(logged).toEqual([expect.objectContaining({ reason: 'wrong_secret' })]);
    });

    it('the 5th wrong code: still 400, and the challenge is closed', async () => {
      challengeIs({ attempts: 4 });

      await expect(service.confirmDeletion(userId, jobId, wrong)).rejects.toMatchObject({
        status: 400,
      });

      expect(writes()).toEqual(['attempts+1', 'consume:attempts_exhausted']);
    });

    it('the 5th code is right: accepted', async () => {
      challengeIs({ attempts: 4 });

      await expect(service.confirmDeletion(userId, jobId, right)).resolves.toMatchObject({ jobId });
    });

    it('a wrong link: 400 without a counter', async () => {
      challengeIs({ method: ConfirmationMethod.MagicLink });

      await expect(
        service.confirmDeletion(userId, jobId, { token: `${challengeId}.${linkSecret}` }),
      ).rejects.toMatchObject({ status: 400 });

      expect(writes()).toEqual([]);
    });

    describe('a job already exists under another key', () => {
      const existing = { jobId: otherJobId, status: 'running' };
      beforeEach(() =>
        jobs.findByUserIdWithLock.mockResolvedValue({ id: otherJobId, userId, status: 'running' }),
      );

      it('the challenge closed as job_exists: that job, nothing written', async () => {
        userIs(UserStatus.Deleting);
        challengeIs({ consumedReason: DeletionConsumedReason.JobExists });

        await expect(service.confirmDeletion(userId, jobId, right)).resolves.toEqual(existing);

        expect(writes()).toEqual([]);
      });

      it('the challenge still open: closed as job_exists, that job', async () => {
        await expect(service.confirmDeletion(userId, jobId, right)).resolves.toEqual(existing);

        expect(writes()).toEqual(['consume:job_exists']);
      });

      it('confirmed by a parallel request: that job for the right secret, 400 for a wrong one', async () => {
        userIs(UserStatus.Deleting);
        challengeIs({ consumedReason: DeletionConsumedReason.Confirmed });

        await expect(service.confirmDeletion(userId, jobId, right)).resolves.toEqual(existing);
        await expect(service.confirmDeletion(userId, jobId, wrong)).rejects.toMatchObject({
          status: 400,
        });

        expect(writes()).toEqual([]);
      });
    });

    it('the same key was accepted while this one waited: its job, the challenge is not looked at', async () => {
      userIs(UserStatus.Deleting);
      jobs.findByIdAndUserId.mockResolvedValue({ id: jobId, userId, status: 'queued' });

      await expect(service.confirmDeletion(userId, jobId, wrong)).resolves.toEqual({
        jobId,
        status: 'queued',
      });

      expect(jobs.findByIdAndUserId).toHaveBeenCalledWith(jobId, userId);
      expect(challenges.findOwnWithLock).not.toHaveBeenCalled();
      expect(writes()).toEqual([]);
    });

    it('closed as job_exists but no job: 503 and the inconsistency event', async () => {
      challengeIs({ consumedReason: DeletionConsumedReason.JobExists });

      await expect(service.confirmDeletion(userId, jobId, right)).rejects.toThrow(
        DeletionInconsistentException,
      );

      expect(logged).toEqual([expect.objectContaining({ event: 'users_deletion_inconsistent' })]);
    });

    it.each<[string, Error, string]>([
      ['the last manager', new LastRbacManagerException(), 'last_manager'],
      ['a key taken meanwhile', new IdempotencyKeyConflictException(), 'key_conflict'],
    ])('%s: thrown, so the transaction rolls back, and logged', async (_n, error, result) => {
      acceptance.startDeletion.mockRejectedValue(error);

      await expect(service.confirmDeletion(userId, jobId, right)).rejects.toBe(error);

      expect(logged).toEqual([
        expect.objectContaining({ event: 'users_deletion_rejected', result }),
      ]);
    });
  });
});
