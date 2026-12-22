import { Logger } from '@nestjs/common';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import {
  ConfirmationAttemptsExhaustedException,
  InvalidConfirmationException,
  ResendCooldownException,
} from '@/core/email-challenge/email-challenge.exceptions';
import { MailService } from '@/core/mail/mail.service';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { LoginChallengeRevoker } from '@/modules/auth/login/confirmation/challenge/login-challenge.revoker';

import { ChallengeNotSentException } from '../common/challenge/challenge-not-sent.exception';
import { LetterLimiter } from '../common/challenge/letter-limiter';
import { UsersSettings } from '../common/users-settings';
import { UserStatus } from '../user-status.enum';
import { EmailTakenException } from '../users.exceptions';
import { UsersService } from '../users.service';
import { DeletionChallengeRevoker } from '../deletion/challenge/deletion-challenge.revoker';
import { EmailChangeChallenge } from './challenge/email-change-challenge.entity';
import { EmailChangeChallengesRepository } from './challenge/email-change-challenges.repository';
import { EmailChangeConsumedReason } from './challenge/email-change-consumed-reason.enum';
import { EmailChangeSecretService } from './email-change-secret.service';
import { EmailChangeSettings } from './email-change-settings';
import { EmailChangeAudit } from './email-change.audit';
import {
  EmailChangeClosedException,
  EmailChangeMailLimitException,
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
  const loginChallenges = { revokeForEmailChange: jest.fn() };
  const deletionChallenges = { revokeForEmailChange: jest.fn() };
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
    mailLimiter as unknown as LetterLimiter,
    mail as unknown as MailService,
    audit as unknown as EmailChangeAudit,
    { publicApiBaseUrl: 'https://api.test' } as UsersSettings,
    loginChallenges as unknown as LoginChallengeRevoker,
    deletionChallenges as unknown as DeletionChallengeRevoker,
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
    mailLimiter.hit.mockResolvedValue({ allowed: true });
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
    mailLimiter.hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 900 });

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

    expect(error).toBeInstanceOf(ChallengeNotSentException);
    expect((error as ChallengeNotSentException).getResponse()).toMatchObject({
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

describe('EmailChangeService.resend', () => {
  const userId = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const challengeId = '7d1e2f3a-4b5c-4d6e-8f70-1a2b3c4d5e6f';
  const now = new Date('2026-12-18T12:00:00Z');
  const secondsAgo = (seconds: number): Date => new Date(now.getTime() - seconds * 1000);

  const challenges = { findOwnWithLock: jest.fn(), consume: jest.fn(), replaceSecret: jest.fn() };
  const users = { findStatusByIdWithLock: jest.fn(), isEmailTaken: jest.fn() };
  const loginChallenges = { revokeForEmailChange: jest.fn() };
  const deletionChallenges = { revokeForEmailChange: jest.fn() };
  const secrets = { hash: jest.fn() };
  const mailLimiter = { hit: jest.fn() };
  const mail = { send: jest.fn() };
  const audit = { resent: jest.fn(), rejected: jest.fn(), emailFailed: jest.fn() };
  const service = new EmailChangeService(
    challenges as unknown as EmailChangeChallengesRepository,
    users as unknown as UsersService,
    secrets as unknown as EmailChangeSecretService,
    { method: ConfirmationMethod.Otp, confirmUrl: 'http://front/confirm' } as EmailChangeSettings,
    mailLimiter as unknown as LetterLimiter,
    mail as unknown as MailService,
    audit as unknown as EmailChangeAudit,
    { publicApiBaseUrl: 'https://api.test' } as UsersSettings,
    loginChallenges as unknown as LoginChallengeRevoker,
    deletionChallenges as unknown as DeletionChallengeRevoker,
  );

  const open = (fields: Partial<EmailChangeChallenge> = {}): EmailChangeChallenge =>
    ({
      id: challengeId,
      userId,
      newEmail: 'new@example.com',
      method: ConfirmationMethod.MagicLink,
      secretHash: 'old-hash',
      attempts: 3,
      lastSentAt: secondsAgo(61),
      consumedAt: null,
      consumedReason: null,
      ...fields,
    }) as EmailChangeChallenge;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
    users.findStatusByIdWithLock.mockResolvedValue({ id: userId, status: UserStatus.Active });
    users.isEmailTaken.mockResolvedValue(false);
    challenges.findOwnWithLock.mockResolvedValue(open());
    secrets.hash.mockImplementation((secret: string) => `hash(${secret})`);
    mailLimiter.hit.mockResolvedValue({ allowed: true });
    mail.send.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('a new secret of the same method to the same address; attempts back to 0', async () => {
    const res = await service.resend(userId, challengeId);

    expect(challenges.findOwnWithLock).toHaveBeenCalledWith(challengeId, userId);
    expect(challenges.replaceSecret).toHaveBeenCalledWith(
      challengeId,
      expect.stringMatching(/^hash\([A-Za-z0-9_-]{43}\)$/),
      now,
    );
    const [letter] = mail.send.mock.calls[0] as [{ to: string; text: string }];
    expect(letter.to).toBe('new@example.com');
    expect(letter.text).toContain(`#token=${challengeId}.`);
    expect(res).toMatchObject({ challengeId, method: ConfirmationMethod.MagicLink });
  });

  it.each([
    ['missing or someone else’s', null, InvalidConfirmationException],
    [
      'replaced',
      open({ consumedAt: now, consumedReason: EmailChangeConsumedReason.Replaced }),
      InvalidConfirmationException,
    ],
    [
      'confirmed',
      open({ consumedAt: now, consumedReason: EmailChangeConsumedReason.Confirmed }),
      InvalidConfirmationException,
    ],
    [
      'user_inactive',
      open({ consumedAt: now, consumedReason: EmailChangeConsumedReason.UserInactive }),
      InvalidConfirmationException,
    ],
    [
      'attempts_exhausted',
      open({ consumedAt: now, consumedReason: EmailChangeConsumedReason.AttemptsExhausted }),
      ConfirmationAttemptsExhaustedException,
    ],
    [
      'admin_override',
      open({ consumedAt: now, consumedReason: EmailChangeConsumedReason.AdminOverride }),
      EmailChangeClosedException,
    ],
    [
      'email_conflict',
      open({ consumedAt: now, consumedReason: EmailChangeConsumedReason.EmailConflict }),
      EmailChangeClosedException,
    ],
  ])('%s challenge: its own answer, no letter', async (_case, row, expected) => {
    challenges.findOwnWithLock.mockResolvedValue(row);

    await expect(service.resend(userId, challengeId)).rejects.toBeInstanceOf(expected);
    expect(challenges.replaceSecret).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('the address was taken since the start: closed as email_conflict, 409, no letter', async () => {
    users.isEmailTaken.mockResolvedValue(true);

    await expect(service.resend(userId, challengeId)).rejects.toBeInstanceOf(
      EmailChangeClosedException,
    );
    expect(users.isEmailTaken).toHaveBeenCalledWith('new@example.com');
    expect(challenges.consume).toHaveBeenCalledWith(
      challengeId,
      EmailChangeConsumedReason.EmailConflict,
      now,
    );
    expect(mailLimiter.hit).not.toHaveBeenCalled();
    expect(challenges.replaceSecret).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('a taken address wins over the 60 s pause: 409, not 429, no letter slot used', async () => {
    users.isEmailTaken.mockResolvedValue(true);
    challenges.findOwnWithLock.mockResolvedValue(open({ lastSentAt: secondsAgo(10) }));

    await expect(service.resend(userId, challengeId)).rejects.toBeInstanceOf(
      EmailChangeClosedException,
    );
    expect(mailLimiter.hit).not.toHaveBeenCalled();
  });

  it('within 60 s of the last letter: 429, the secret stays', async () => {
    challenges.findOwnWithLock.mockResolvedValue(open({ lastSentAt: secondsAgo(10) }));

    await expect(service.resend(userId, challengeId)).rejects.toBeInstanceOf(
      ResendCooldownException,
    );
    expect(challenges.replaceSecret).not.toHaveBeenCalled();
  });

  it('over 5 letters an hour: 429, the old secret stays', async () => {
    mailLimiter.hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 900 });

    await expect(service.resend(userId, challengeId)).rejects.toBeInstanceOf(
      EmailChangeMailLimitException,
    );
    expect(challenges.replaceSecret).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('SMTP fails after COMMIT: 503 with the challenge, the new secret is kept', async () => {
    mail.send.mockRejectedValue(new Error('down'));

    const error = await service.resend(userId, challengeId).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ChallengeNotSentException);
    expect((error as ChallengeNotSentException).getResponse()).toMatchObject({
      challengeId,
      retryAfterSeconds: 60,
    });
    expect(challenges.replaceSecret).toHaveBeenCalled();
  });

  it('the user is no longer active: the challenge closes as user_inactive, 401', async () => {
    users.findStatusByIdWithLock.mockResolvedValue({ id: userId, status: UserStatus.Blocked });

    await expect(service.resend(userId, challengeId)).rejects.toBeInstanceOf(
      InvalidSessionException,
    );
    expect(challenges.consume).toHaveBeenCalledWith(
      challengeId,
      EmailChangeConsumedReason.UserInactive,
      now,
    );
    expect(mail.send).not.toHaveBeenCalled();
  });
});

describe('EmailChangeService.confirm', () => {
  const userId = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const challengeId = '7d1e2f3a-4b5c-4d6e-8f70-1a2b3c4d5e6f';
  const now = new Date('2026-12-18T12:00:00Z');
  const minutesAgo = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);
  const profile = {
    id: userId,
    email: 'new@example.com',
    displayName: null,
    photoKey: null,
    status: UserStatus.Active,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: now,
  };

  const challenges = {
    findOwnWithLock: jest.fn(),
    consume: jest.fn(),
    incrementAttempts: jest.fn(),
  };
  const users = {
    findStatusByIdWithLock: jest.fn(),
    changeEmail: jest.fn(),
    findProfileByIdWithLock: jest.fn(),
  };
  const secrets = { matches: jest.fn() };
  const loginChallenges = { revokeForEmailChange: jest.fn() };
  const deletionChallenges = { revokeForEmailChange: jest.fn() };
  const audit = { confirmed: jest.fn(), rejected: jest.fn() };
  const service = new EmailChangeService(
    challenges as unknown as EmailChangeChallengesRepository,
    users as unknown as UsersService,
    secrets as unknown as EmailChangeSecretService,
    { method: ConfirmationMethod.Otp, confirmUrl: 'http://front/confirm' } as EmailChangeSettings,
    {} as LetterLimiter,
    {} as MailService,
    audit as unknown as EmailChangeAudit,
    { publicApiBaseUrl: 'https://api.test' } as UsersSettings,
    loginChallenges as unknown as LoginChallengeRevoker,
    deletionChallenges as unknown as DeletionChallengeRevoker,
  );

  const open = (fields: Partial<EmailChangeChallenge> = {}): EmailChangeChallenge =>
    ({
      id: challengeId,
      userId,
      newEmail: 'new@example.com',
      method: ConfirmationMethod.Otp,
      secretHash: 'hash',
      attempts: 0,
      lastSentAt: minutesAgo(1),
      consumedAt: null,
      consumedReason: null,
      ...fields,
    }) as EmailChangeChallenge;
  const otp = { challengeId, code: '004217' };

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
    users.findStatusByIdWithLock.mockResolvedValue({ id: userId, status: UserStatus.Active });
    users.findProfileByIdWithLock.mockResolvedValue(profile);
    challenges.findOwnWithLock.mockResolvedValue(open());
    secrets.matches.mockReturnValue(true);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('the right code: email changed, challenge confirmed, safe profile', async () => {
    const res = await service.confirm(userId, otp);

    expect(secrets.matches).toHaveBeenCalledWith('004217', 'hash');
    expect(users.changeEmail).toHaveBeenCalledWith(userId, 'new@example.com');
    expect(challenges.consume).toHaveBeenCalledWith(
      challengeId,
      EmailChangeConsumedReason.Confirmed,
      now,
    );
    expect(res).toMatchObject({ id: userId, email: 'new@example.com', photoUrl: null });
    expect(loginChallenges.revokeForEmailChange).toHaveBeenCalledWith(userId);
    expect(deletionChallenges.revokeForEmailChange).toHaveBeenCalledWith(userId);
    expect(audit.confirmed).toHaveBeenCalledWith({
      userId,
      challengeId,
      method: ConfirmationMethod.Otp,
    });
  });

  it('a link token is split into the challenge and the secret', async () => {
    challenges.findOwnWithLock.mockResolvedValue(open({ method: ConfirmationMethod.MagicLink }));

    await service.confirm(userId, { token: `${challengeId}.secret43` });

    expect(challenges.findOwnWithLock).toHaveBeenCalledWith(challengeId, userId);
    expect(secrets.matches).toHaveBeenCalledWith('secret43', 'hash');
  });

  it('a wrong code: 400, attempts + 1, the challenge stays open', async () => {
    secrets.matches.mockReturnValue(false);
    challenges.findOwnWithLock.mockResolvedValue(open({ attempts: 3 }));

    await expect(service.confirm(userId, otp)).rejects.toBeInstanceOf(InvalidConfirmationException);
    expect(challenges.incrementAttempts).toHaveBeenCalledWith(challengeId);
    expect(challenges.consume).not.toHaveBeenCalled();
    expect(users.changeEmail).not.toHaveBeenCalled();
  });

  it('the 5th wrong code: still 400, and the challenge closes as attempts_exhausted', async () => {
    secrets.matches.mockReturnValue(false);
    challenges.findOwnWithLock.mockResolvedValue(open({ attempts: 4 }));

    await expect(service.confirm(userId, otp)).rejects.toBeInstanceOf(InvalidConfirmationException);
    expect(challenges.consume).toHaveBeenCalledWith(
      challengeId,
      EmailChangeConsumedReason.AttemptsExhausted,
      now,
    );
    expect(audit.rejected).toHaveBeenCalledWith('attempts_exhausted', expect.anything());
  });

  it('a wrong link: 400 without counting', async () => {
    secrets.matches.mockReturnValue(false);
    challenges.findOwnWithLock.mockResolvedValue(open({ method: ConfirmationMethod.MagicLink }));

    await expect(service.confirm(userId, { token: `${challengeId}.wrong` })).rejects.toBeInstanceOf(
      InvalidConfirmationException,
    );
    expect(challenges.incrementAttempts).not.toHaveBeenCalled();
  });

  it('expired: 400 before the secret is checked, nothing counted', async () => {
    challenges.findOwnWithLock.mockResolvedValue(open({ lastSentAt: minutesAgo(10) }));

    await expect(service.confirm(userId, otp)).rejects.toBeInstanceOf(InvalidConfirmationException);
    expect(secrets.matches).not.toHaveBeenCalled();
    expect(challenges.incrementAttempts).not.toHaveBeenCalled();
  });

  it('the address was taken meanwhile: challenge closed as email_conflict, 409', async () => {
    users.changeEmail.mockRejectedValue(new EmailTakenException());

    await expect(service.confirm(userId, otp)).rejects.toBeInstanceOf(EmailChangeClosedException);
    expect(challenges.consume).toHaveBeenCalledWith(
      challengeId,
      EmailChangeConsumedReason.EmailConflict,
      now,
    );
    expect(audit.rejected).toHaveBeenCalledWith('email_conflict', expect.anything());
    expect(loginChallenges.revokeForEmailChange).not.toHaveBeenCalled();
    expect(deletionChallenges.revokeForEmailChange).not.toHaveBeenCalled();
  });

  it('the user is no longer active: challenge closed as user_inactive, 401, email kept', async () => {
    users.findStatusByIdWithLock.mockResolvedValue({ id: userId, status: UserStatus.Blocked });

    await expect(service.confirm(userId, otp)).rejects.toBeInstanceOf(InvalidSessionException);
    expect(challenges.consume).toHaveBeenCalledWith(
      challengeId,
      EmailChangeConsumedReason.UserInactive,
      now,
    );
    expect(secrets.matches).not.toHaveBeenCalled();
    expect(users.changeEmail).not.toHaveBeenCalled();
  });

  it('any other database error is not turned into a refusal', async () => {
    const failure = new Error('connection lost');
    users.changeEmail.mockRejectedValue(failure);

    await expect(service.confirm(userId, otp)).rejects.toBe(failure);
    expect(challenges.consume).not.toHaveBeenCalled();
  });
});
