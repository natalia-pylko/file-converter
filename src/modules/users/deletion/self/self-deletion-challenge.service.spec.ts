import { Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import {
  InvalidConfirmationException,
  ResendCooldownException,
} from '@/core/email-challenge/email-challenge.exceptions';
import type { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import type { MailService } from '@/core/mail/mail.service';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';

import { ChallengeNotSentException } from '../../common/challenge/challenge-not-sent.exception';
import type { LetterLimiter } from '../../common/challenge/letter-limiter';
import { UserStatus } from '../../user-status.enum';
import type { UsersService } from '../../users.service';
import type { DeletionChallenge } from '../challenge/deletion-challenge.entity';
import type { DeletionChallengesRepository } from '../challenge/deletion-challenges.repository';
import { DeletionConsumedReason } from '../challenge/deletion-consumed-reason.enum';
import type { DeletionAudit } from '../deletion.audit';
import {
  DeletionAlreadyStartedException,
  DeletionMailLimitException,
  DeletionNotReadyException,
  DeletionUnavailableException,
} from '../deletion.exceptions';
import type { DeletionJobsRepository } from '../job/deletion-jobs.repository';
import type { DeletionSecretService } from './deletion-secret.service';
import { SelfDeletionChallengeService } from './self-deletion-challenge.service';
import type { SelfDeletionSettings } from './self-deletion-settings';
import { SelfDeletionAudit } from './self-deletion.audit';

// Unit tests have no transactional context; the real rollback and locks are proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

const userId = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
const email = 'self@example.com';
const now = new Date('2026-12-22T12:00:00Z');
const secondsAgo = (seconds: number) => new Date(now.getTime() - seconds * 1000);

const challenge = (fields: Partial<DeletionChallenge> = {}) =>
  ({
    id: 'c-new',
    userId,
    method: ConfirmationMethod.Otp,
    secretHash: 'hash(old)',
    attempts: 0,
    lastSentAt: now,
    consumedAt: null,
    consumedReason: null,
    ...fields,
  }) as DeletionChallenge;

describe('SelfDeletionChallengeService', () => {
  const users = { findStatusByIdWithLock: jest.fn() };
  const challenges = {
    findOpenByUserIdWithLock: jest.fn(),
    findOwnWithLock: jest.fn(),
    create: jest.fn(),
    consume: jest.fn(),
    replaceSecret: jest.fn(),
  };
  const jobs = { findByUserIdWithLock: jest.fn() };
  const secrets = { hash: jest.fn() };
  const letterLimiter = { hit: jest.fn() };
  const mail = { send: jest.fn() };
  const deletionAudit = { notReady: jest.fn() };
  const coverage = { tablesWithoutEraser: jest.fn() };
  const settings = {
    method: ConfirmationMethod.Otp,
    confirmUrl: 'http://localhost:5174/confirm-deletion',
  };
  const service = new SelfDeletionChallengeService(
    users as unknown as UsersService,
    challenges as unknown as DeletionChallengesRepository,
    jobs as unknown as DeletionJobsRepository,
    secrets as unknown as DeletionSecretService,
    settings as SelfDeletionSettings,
    letterLimiter as unknown as LetterLimiter,
    mail as unknown as MailService,
    new SelfDeletionAudit(),
    deletionAudit as unknown as DeletionAudit,
    coverage as unknown as UserDataCoverageCheck,
  );
  let logged: unknown[];

  const userIs = (status: UserStatus) =>
    users.findStatusByIdWithLock.mockResolvedValue({ id: userId, status, email });
  const reasons = () => logged.map((entry) => (entry as { reason?: string }).reason);
  const nothingWrittenOrSent = () => {
    for (const write of [
      challenges.create,
      challenges.consume,
      challenges.replaceSecret,
      mail.send,
    ]) {
      expect(write).not.toHaveBeenCalled();
    }
  };

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((entry) => void logged.push(entry));
    }
    settings.method = ConfirmationMethod.Otp;
    userIs(UserStatus.Active);
    challenges.findOpenByUserIdWithLock.mockResolvedValue(null);
    challenges.create.mockImplementation(() => Promise.resolve(challenge()));
    jobs.findByUserIdWithLock.mockResolvedValue(null);
    secrets.hash.mockImplementation((secret: string) => `hash(${secret})`);
    letterLimiter.hit.mockResolvedValue({ allowed: true });
    mail.send.mockResolvedValue(undefined);
    coverage.tablesWithoutEraser.mockReturnValue([]);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('start', () => {
    it('creates a challenge with the server method and mails the code to the current address', async () => {
      const res = await service.start(userId);

      expect(challenges.create).toHaveBeenCalledWith(
        userId,
        ConfirmationMethod.Otp,
        expect.stringMatching(/^hash\(\d{6}\)$/),
        now,
      );
      const [letter] = mail.send.mock.calls[0] as [{ to: string; text: string }];
      expect(letter.to).toBe(email);
      const code = /code: (\d{6})/.exec(letter.text)?.[1] as string;
      expect(secrets.hash).toHaveBeenCalledWith(code);
      expect(res).toEqual({
        confirmationRequired: true,
        method: ConfirmationMethod.Otp,
        challengeId: 'c-new',
        expiresInSeconds: 600,
        resendAfterSeconds: 60,
      });
      const log = JSON.stringify(logged);
      expect(log).toContain('users_self_deletion_challenge_created');
      for (const secret of [userId, email, 'c-new', code]) {
        expect(log).not.toContain(secret);
      }
    });

    it('magic_link in the settings: the challenge, the answer and the letter use it', async () => {
      settings.method = ConfirmationMethod.MagicLink;
      challenges.create.mockImplementation((_id, method: ConfirmationMethod) =>
        Promise.resolve(challenge({ method })),
      );

      const res = await service.start(userId);

      expect(res.method).toBe(ConfirmationMethod.MagicLink);
      const [letter] = mail.send.mock.calls[0] as [{ text: string }];
      expect(letter.text).toMatch(/confirm-deletion#token=c-new\.[A-Za-z0-9_-]{43}/);
    });

    it('replaces an open challenge older than 60 s', async () => {
      challenges.findOpenByUserIdWithLock.mockResolvedValue(
        challenge({ id: 'c-old', lastSentAt: secondsAgo(61) }),
      );

      await service.start(userId);

      expect(challenges.consume).toHaveBeenCalledWith(
        'c-old',
        DeletionConsumedReason.Replaced,
        now,
      );
      expect(challenges.create).toHaveBeenCalled();
    });

    it('a letter less than 60 s ago: 429 with the seconds left, the limit is not spent', async () => {
      challenges.findOpenByUserIdWithLock.mockResolvedValue(
        challenge({ lastSentAt: secondsAgo(20) }),
      );

      const error = await service.start(userId).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ResendCooldownException);
      expect((error as ResendCooldownException).retryAfterSeconds).toBe(40);
      expect(letterLimiter.hit).not.toHaveBeenCalled();
      expect(reasons()).toEqual(['cooldown']);
      nothingWrittenOrSent();
    });

    it('over 5 letters an hour: 429 with the seconds left', async () => {
      letterLimiter.hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 900 });

      const error = await service.start(userId).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(DeletionMailLimitException);
      expect((error as DeletionMailLimitException).retryAfterSeconds).toBe(900);
      expect(letterLimiter.hit).toHaveBeenCalledWith('deletion', userId);
      expect(reasons()).toEqual(['mail_limit']);
      nothingWrittenOrSent();
    });

    it('a job already exists: 409, no letter', async () => {
      userIs(UserStatus.Deleting);
      jobs.findByUserIdWithLock.mockResolvedValue({ id: 'a'.repeat(32) });

      await expect(service.start(userId)).rejects.toBeInstanceOf(DeletionAlreadyStartedException);

      expect(reasons()).toEqual(['job_exists']);
      nothingWrittenOrSent();
    });

    it('blocked after the guard: 401', async () => {
      userIs(UserStatus.Blocked);

      await expect(service.start(userId)).rejects.toBeInstanceOf(InvalidSessionException);

      expect(reasons()).toEqual(['user_inactive']);
      nothingWrittenOrSent();
    });

    it('user data without an eraser: 503 before any lock', async () => {
      coverage.tablesWithoutEraser.mockReturnValue(['secret_table']);

      await expect(service.start(userId)).rejects.toBeInstanceOf(DeletionNotReadyException);

      expect(deletionAudit.notReady).toHaveBeenCalledWith('self_deletion');
      expect(users.findStatusByIdWithLock).not.toHaveBeenCalled();
      nothingWrittenOrSent();
    });

    it('the challenge was not saved: 503 without a letter, the log has the code only', async () => {
      challenges.create.mockRejectedValue(
        new QueryFailedError(
          'INSERT INTO deletion_challenges',
          [userId],
          Object.assign(new Error(`deadlock on ${userId}`), { code: '40P01' }),
        ),
      );

      await expect(service.start(userId)).rejects.toBeInstanceOf(DeletionUnavailableException);

      expect(mail.send).not.toHaveBeenCalled();
      expect(logged).toEqual([
        expect.objectContaining({
          event: 'users_self_deletion_challenge_failed',
          errorCode: '40P01',
        }),
      ]);
      expect(JSON.stringify(logged)).not.toContain(userId);
    });

    it('SMTP down: 503 with the challenge and the pause left, no address in the log', async () => {
      mail.send.mockRejectedValue(
        Object.assign(new Error(`rejected ${email}`), { code: 'ECONNECTION' }),
      );

      const error = await service.start(userId).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ChallengeNotSentException);
      expect((error as ChallengeNotSentException).getResponse()).toMatchObject({
        confirmationRequired: true,
        method: 'otp',
        challengeId: 'c-new',
        retryAfterSeconds: 60,
      });
      expect(logged).toContainEqual(
        expect.objectContaining({
          event: 'users_self_deletion_letter_failed',
          errorCode: 'ECONNECTION',
        }),
      );
      expect(JSON.stringify(logged)).not.toContain(email);
    });
  });

  describe('resend', () => {
    const own = (fields: Partial<DeletionChallenge> = {}) =>
      challenges.findOwnWithLock.mockResolvedValue(
        challenge({ id: 'c1', lastSentAt: secondsAgo(61), attempts: 3, ...fields }),
      );

    it('replaces the secret of the same challenge and mails the new code to the current address', async () => {
      own();

      const res = await service.resend(userId, 'c1');

      expect(challenges.findOwnWithLock).toHaveBeenCalledWith('c1', userId);
      const [letter] = mail.send.mock.calls[0] as [{ to: string; text: string }];
      const code = /code: (\d{6})/.exec(letter.text)?.[1] as string;
      expect(letter.to).toBe(email);
      expect(challenges.replaceSecret).toHaveBeenCalledWith('c1', `hash(${code})`, now);
      expect(challenges.create).not.toHaveBeenCalled();
      expect(res).toMatchObject({ challengeId: 'c1', method: 'otp', resendAfterSeconds: 60 });
      expect(JSON.stringify(logged)).toContain('users_self_deletion_challenge_resent');
    });

    it('keeps the method of the challenge when the setting is another one', async () => {
      own({ method: ConfirmationMethod.MagicLink });

      const res = await service.resend(userId, 'c1');

      expect(res.method).toBe(ConfirmationMethod.MagicLink);
      const [letter] = mail.send.mock.calls[0] as [{ text: string }];
      expect(letter.text).toContain('#token=c1.');
    });

    it('user data without an eraser: 503 before any lock', async () => {
      own();
      coverage.tablesWithoutEraser.mockReturnValue(['secret_table']);

      await expect(service.resend(userId, 'c1')).rejects.toBeInstanceOf(DeletionNotReadyException);

      expect(users.findStatusByIdWithLock).not.toHaveBeenCalled();
      nothingWrittenOrSent();
    });

    it('unknown or someone else’s challenge: 400', async () => {
      challenges.findOwnWithLock.mockResolvedValue(null);

      await expect(service.resend(userId, 'c1')).rejects.toBeInstanceOf(
        InvalidConfirmationException,
      );

      expect(reasons()).toEqual(['not_found']);
      nothingWrittenOrSent();
    });

    it.each([
      [DeletionConsumedReason.Replaced, 400],
      [DeletionConsumedReason.Confirmed, 400],
      [DeletionConsumedReason.UserInactive, 400],
      [DeletionConsumedReason.EmailChanged, 400],
      [DeletionConsumedReason.AttemptsExhausted, 429],
      [DeletionConsumedReason.JobExists, 409],
    ])('closed as %s: %i, nothing written or sent', async (consumedReason, status) => {
      own({ consumedAt: now, consumedReason });

      await expect(service.resend(userId, 'c1')).rejects.toMatchObject({ status });

      nothingWrittenOrSent();
    });

    it('a letter less than 60 s ago: 429, the limit is not spent', async () => {
      own({ lastSentAt: secondsAgo(20) });

      await expect(service.resend(userId, 'c1')).rejects.toMatchObject({ retryAfterSeconds: 40 });

      expect(letterLimiter.hit).not.toHaveBeenCalled();
      nothingWrittenOrSent();
    });

    it('spends the same hourly limit as start', async () => {
      own();
      letterLimiter.hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 900 });

      await expect(service.resend(userId, 'c1')).rejects.toBeInstanceOf(DeletionMailLimitException);

      expect(letterLimiter.hit).toHaveBeenCalledWith('deletion', userId);
      nothingWrittenOrSent();
    });

    it('a user blocked meanwhile: 401 and the challenge is closed', async () => {
      own();
      userIs(UserStatus.Blocked);

      await expect(service.resend(userId, 'c1')).rejects.toBeInstanceOf(InvalidSessionException);

      expect(challenges.consume).toHaveBeenCalledWith(
        'c1',
        DeletionConsumedReason.UserInactive,
        now,
      );
      expect(mail.send).not.toHaveBeenCalled();
    });
  });
});
