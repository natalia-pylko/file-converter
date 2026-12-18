import { Logger } from '@nestjs/common';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { ResendCooldownException } from '@/core/email-challenge/email-challenge.exceptions';
import { MailService } from '@/core/mail/mail.service';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';

import { UserStatus } from '../user-status.enum';
import { EmailTakenException } from '../users.exceptions';
import { UsersService } from '../users.service';
import { EmailChangeConsumedReason } from './challenge/email-change-consumed-reason.enum';
import { EmailChangeChallenge } from './challenge/email-change-challenge.entity';
import { EmailChangeChallengesRepository } from './challenge/email-change-challenges.repository';
import { EmailChangeMailLimiter } from './email-change-mail.limiter';
import { EmailChangeSecretService } from './email-change-secret.service';
import { EmailChangeSettings } from './email-change-settings';
import { EmailChangeAudit } from './email-change.audit';
import {
  EmailChangeMailLimitException,
  EmailChangeNotSentException,
  SameEmailException,
} from './email-change.exceptions';
import { EmailChangeService } from './email-change.service';

// Unit tests have no transactional context; real locks and rollbacks are proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

describe('EmailChangeService.start', () => {
  const userId = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const now = new Date('2026-12-18T12:00:00Z');
  const secondsAgo = (seconds: number): Date => new Date(now.getTime() - seconds * 1000);

  const challenges = {
    findOpenByUserIdWithLock: jest.fn(),
    consume: jest.fn(),
    create: jest.fn(),
  };
  const users = { findStatusByIdWithLock: jest.fn(), isEmailTaken: jest.fn() };
  const secrets = { hash: jest.fn((secret: string) => `hash(${secret})`) };
  const settings = { method: ConfirmationMethod.Otp, confirmUrl: 'http://front/confirm' };
  const mailLimiter = { hit: jest.fn() };
  const mail = { send: jest.fn() };
  const audit = {
    created: jest.fn(),
    rejected: jest.fn(),
    emailFailed: jest.fn(),
  };
  const service = new EmailChangeService(
    challenges as unknown as EmailChangeChallengesRepository,
    users as unknown as UsersService,
    secrets as unknown as EmailChangeSecretService,
    settings as EmailChangeSettings,
    mailLimiter as unknown as EmailChangeMailLimiter,
    mail as unknown as MailService,
    audit as unknown as EmailChangeAudit,
  );

  const challenge = (fields: Partial<EmailChangeChallenge> = {}): EmailChangeChallenge =>
    ({
      id: 'c-new',
      userId,
      newEmail: 'new@example.com',
      method: ConfirmationMethod.Otp,
      secretHash: 'h',
      attempts: 0,
      lastSentAt: now,
      consumedAt: null,
      consumedReason: null,
      ...fields,
    }) as EmailChangeChallenge;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    users.findStatusByIdWithLock.mockResolvedValue({
      id: userId,
      status: UserStatus.Active,
      email: 'old@example.com',
    });
    users.isEmailTaken.mockResolvedValue(false);
    challenges.findOpenByUserIdWithLock.mockResolvedValue(null);
    challenges.create.mockImplementation(() => Promise.resolve(challenge()));
    mailLimiter.hit.mockResolvedValue(undefined);
    mail.send.mockResolvedValue(undefined);
    secrets.hash.mockImplementation((secret: string) => `hash(${secret})`);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('creates a challenge with the server method and sends the code only to the new address', async () => {
    const res = await service.start(userId, 'new@example.com');

    expect(challenges.create).toHaveBeenCalledWith(
      userId,
      'new@example.com',
      ConfirmationMethod.Otp,
      expect.stringMatching(/^hash\(\d{6}\)$/),
      now,
    );
    expect(mail.send).toHaveBeenCalledTimes(1);
    const [letter] = mail.send.mock.calls[0] as [{ to: string; text: string }];
    expect(letter.to).toBe('new@example.com');
    expect(res).toEqual({
      confirmationRequired: true,
      method: ConfirmationMethod.Otp,
      challengeId: 'c-new',
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
  });

  it('replaces an open challenge older than 60 s as `replaced`', async () => {
    challenges.findOpenByUserIdWithLock.mockResolvedValue(
      challenge({ id: 'c-old', lastSentAt: secondsAgo(61) }),
    );

    await service.start(userId, 'new@example.com');

    expect(challenges.consume).toHaveBeenCalledWith(
      'c-old',
      EmailChangeConsumedReason.Replaced,
      now,
    );
    expect(challenges.create).toHaveBeenCalled();
  });

  it('a letter less than 60 s ago: 429 with the seconds left, nothing written or sent', async () => {
    challenges.findOpenByUserIdWithLock.mockResolvedValue(
      challenge({ lastSentAt: secondsAgo(20) }),
    );

    const error = await service.start(userId, 'new@example.com').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ResendCooldownException);
    expect((error as ResendCooldownException).retryAfterSeconds).toBe(40);
    expect(mailLimiter.hit).not.toHaveBeenCalled();
    expect(challenges.consume).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('over 5 letters an hour: 429, nothing written or sent', async () => {
    mailLimiter.hit.mockRejectedValue(new EmailChangeMailLimitException(900));

    await expect(service.start(userId, 'new@example.com')).rejects.toBeInstanceOf(
      EmailChangeMailLimitException,
    );
    expect(audit.rejected).toHaveBeenCalledWith('mail_limit', { userId });
    expect(challenges.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('the current address: 409 before the challenge is read', async () => {
    await expect(service.start(userId, 'old@example.com')).rejects.toBeInstanceOf(
      SameEmailException,
    );
    expect(challenges.findOpenByUserIdWithLock).not.toHaveBeenCalled();
  });

  it('an address of another user: 409', async () => {
    users.isEmailTaken.mockResolvedValue(true);

    await expect(service.start(userId, 'new@example.com')).rejects.toBeInstanceOf(
      EmailTakenException,
    );
    expect(challenges.create).not.toHaveBeenCalled();
  });

  it('the user stopped being active after the guard: 401 invalid_session', async () => {
    users.findStatusByIdWithLock.mockResolvedValue({
      id: userId,
      status: UserStatus.Blocked,
      email: 'old@example.com',
    });

    await expect(service.start(userId, 'new@example.com')).rejects.toBeInstanceOf(
      InvalidSessionException,
    );
    expect(challenges.create).not.toHaveBeenCalled();
  });

  it('SMTP fails after COMMIT: 503 with the challenge to resend, the challenge stays', async () => {
    mail.send.mockRejectedValue(Object.assign(new Error('down'), { code: 'ECONNECTION' }));

    const error = await service.start(userId, 'new@example.com').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EmailChangeNotSentException);
    expect((error as EmailChangeNotSentException).getResponse()).toMatchObject({
      confirmationRequired: true,
      method: ConfirmationMethod.Otp,
      challengeId: 'c-new',
      retryAfterSeconds: 60,
    });
    expect(audit.emailFailed).toHaveBeenCalledWith(
      { userId, challengeId: 'c-new', method: ConfirmationMethod.Otp },
      'ECONNECTION',
    );
    expect(challenges.consume).not.toHaveBeenCalled();
  });
});
