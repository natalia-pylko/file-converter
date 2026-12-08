import { MailMessage, MailService } from '@/core/mail/mail.service';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { InvalidCredentialsException } from '@/modules/auth/auth.exceptions';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { ResendCooldownException } from '@/modules/auth/email-challenge/email-challenge.exceptions';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { LoginChallengeConsumedReason } from './login-challenge-consumed-reason.enum';
import { LoginChallenge } from './login-challenge.entity';
import { LoginChallengesRepository } from './login-challenges.repository';
import { LoginConfirmationSecretService } from './login-confirmation-secret.service';
import { LoginConfirmationSettings } from './login-confirmation-settings';
import { LoginConfirmationEmailNotSentException } from './login-confirmation.exceptions';
import { LoginConfirmationService } from './login-confirmation.service';

// Unit tests have no transactional context; the real wrapper is checked in e2e.
jest.mock('typeorm-transactional', () => ({
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

const USER_ID = 'uuid-1';
const EMAIL = 'user@example.com';
const secondsAgo = (seconds: number): Date => new Date(Date.now() - seconds * 1000);
const attempt = (fields: Partial<LoginChallenge> = {}): LoginChallenge =>
  ({
    id: 'attempt-new',
    userId: USER_ID,
    method: ConfirmationMethod.Otp,
    lastSentAt: new Date(),
    ...fields,
  }) as LoginChallenge;

describe('LoginConfirmationService.start', () => {
  const challenges = {
    findOpenByUserId: jest.fn(),
    findOpenByUserIdWithLock: jest.fn(),
    consume: jest.fn(),
    create: jest.fn(),
  };
  const users = { findStatusByIdWithLock: jest.fn() };
  const secrets = { hash: jest.fn((secret: string) => `hmac(${secret})`) };
  const mail = { send: jest.fn<Promise<void>, [MailMessage]>() };
  const settings = {
    method: ConfirmationMethod.Otp,
    confirmUrl: 'http://localhost:5174/confirm-login',
  };
  const audit = {
    challengeCreated: jest.fn(),
    challengeRejected: jest.fn(),
    challengeEmailFailed: jest.fn(),
    loginFailed: jest.fn(),
  };
  const service = new LoginConfirmationService(
    challenges as unknown as LoginChallengesRepository,
    users as unknown as UsersService,
    secrets as unknown as LoginConfirmationSecretService,
    mail as unknown as MailService,
    settings as unknown as LoginConfirmationSettings,
    audit as unknown as AuthAudit,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    settings.method = ConfirmationMethod.Otp;
    challenges.findOpenByUserId.mockResolvedValue(null);
    challenges.findOpenByUserIdWithLock.mockResolvedValue(null);
    challenges.create.mockImplementation(
      (userId: string, method: ConfirmationMethod, secretHash: string, lastSentAt: Date) =>
        attempt({ userId, method, secretHash, lastSentAt }),
    );
    users.findStatusByIdWithLock.mockResolvedValue({ id: USER_ID, status: UserStatus.Active });
    mail.send.mockResolvedValue(undefined);
  });

  const letterText = (): string => mail.send.mock.calls[0][0].text;
  const sentCode = (): string => /code: (\d{6})/.exec(letterText())![1];

  it('creates an attempt with the HMAC of the code, sends the code, returns the 202 body', async () => {
    const response = await service.start(USER_ID, EMAIL);

    expect(response).toMatchObject({
      confirmationRequired: true,
      method: ConfirmationMethod.Otp,
      attemptId: 'attempt-new',
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
    const code = sentCode();
    expect(challenges.create).toHaveBeenCalledWith(
      USER_ID,
      ConfirmationMethod.Otp,
      `hmac(${code})`,
      expect.any(Date),
    );
    expect(mail.send).toHaveBeenCalledWith(expect.objectContaining({ to: EMAIL }));
    expect(audit.challengeCreated).toHaveBeenCalledWith({
      userId: USER_ID,
      attemptId: 'attempt-new',
      method: ConfirmationMethod.Otp,
    });
  });

  it('magic link: only the secret part of the token is hashed', async () => {
    settings.method = ConfirmationMethod.MagicLink;

    await service.start(USER_ID, EMAIL);

    const token = /#token=attempt-new\.([A-Za-z0-9_-]{43})/.exec(letterText())![1];
    expect(challenges.create).toHaveBeenCalledWith(
      USER_ID,
      ConfirmationMethod.MagicLink,
      `hmac(${token})`,
      expect.any(Date),
    );
  });

  it('a letter less than 60 s ago: 429 with the seconds left, before any lock or write', async () => {
    challenges.findOpenByUserId.mockResolvedValue(
      attempt({ id: 'attempt-old', lastSentAt: secondsAgo(10) }),
    );

    const error = await service.start(USER_ID, EMAIL).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ResendCooldownException);
    expect((error as ResendCooldownException).retryAfterSeconds).toBe(50);
    expect(audit.challengeRejected).toHaveBeenCalledWith(
      'cooldown',
      expect.objectContaining({ attemptId: 'attempt-old' }),
    );
    expect(users.findStatusByIdWithLock).not.toHaveBeenCalled();
    expect(challenges.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('after the pause: the old attempt is replaced by a new one', async () => {
    const old = attempt({ id: 'attempt-old', lastSentAt: secondsAgo(61) });
    challenges.findOpenByUserId.mockResolvedValue(old);
    challenges.findOpenByUserIdWithLock.mockResolvedValue(old);

    await service.start(USER_ID, EMAIL);

    expect(challenges.consume).toHaveBeenCalledWith(
      'attempt-old',
      LoginChallengeConsumedReason.Replaced,
      expect.any(Date),
    );
    expect(challenges.create).toHaveBeenCalled();
  });

  it('a parallel login sent a letter after the first check: 429 under the lock, nothing written', async () => {
    challenges.findOpenByUserIdWithLock.mockResolvedValue(attempt({ id: 'attempt-parallel' }));

    await expect(service.start(USER_ID, EMAIL)).rejects.toBeInstanceOf(ResendCooldownException);
    expect(challenges.consume).not.toHaveBeenCalled();
    expect(challenges.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it.each([
    ['blocked meanwhile', { id: USER_ID, status: UserStatus.Pending }],
    ['deleted meanwhile', null],
  ])('user %s: the login 401, no attempt and no letter', async (_case, user) => {
    users.findStatusByIdWithLock.mockResolvedValue(user);

    await expect(service.start(USER_ID, EMAIL)).rejects.toBeInstanceOf(InvalidCredentialsException);
    expect(audit.loginFailed).toHaveBeenCalledWith({ userId: USER_ID }, 'user_inactive');
    expect(challenges.findOpenByUserIdWithLock).not.toHaveBeenCalled();
    expect(challenges.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('SMTP fails after COMMIT: 503 with the attempt and the pause, the attempt stays', async () => {
    mail.send.mockRejectedValue(
      Object.assign(new Error('smtp down, to user@example.com'), { code: 'ECONNECTION' }),
    );

    const error = await service.start(USER_ID, EMAIL).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LoginConfirmationEmailNotSentException);
    expect((error as LoginConfirmationEmailNotSentException).getResponse()).toMatchObject({
      statusCode: 503,
      code: 'confirmation_email_not_sent',
      confirmationRequired: true,
      method: ConfirmationMethod.Otp,
      attemptId: 'attempt-new',
      retryAfterSeconds: 60,
    });
    expect(
      JSON.stringify((error as LoginConfirmationEmailNotSentException).getResponse()),
    ).not.toContain(sentCode());
    expect(audit.challengeEmailFailed).toHaveBeenCalledWith(
      expect.objectContaining({ attemptId: 'attempt-new' }),
      'ECONNECTION',
    );
    expect(challenges.consume).not.toHaveBeenCalled();
  });
});
