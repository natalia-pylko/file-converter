import { MailMessage, MailService } from '@/core/mail/mail.service';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import {
  InvalidCredentialsException,
  TokenSigningFailedException,
} from '@/modules/auth/auth.exceptions';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import {
  InvalidConfirmationException,
  ResendCooldownException,
} from '@/modules/auth/email-challenge/email-challenge.exceptions';
import { TokenService } from '@/modules/auth/tokens/token.service';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { LoginChallengeConsumedReason } from './challenge/login-challenge-consumed-reason.enum';
import { LoginChallenge } from './challenge/login-challenge.entity';
import { LoginChallengesRepository } from './challenge/login-challenges.repository';
import { LoginConfirmationSecretService } from './login-confirmation-secret.service';
import { LoginConfirmationSettings } from './login-confirmation-settings';
import {
  LoginAttemptsExhaustedException,
  LoginConfirmationEmailNotSentException,
} from './login-confirmation.exceptions';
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
    {} as TokenService,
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

  it('the attempt is not saved: the error goes up, no letter', async () => {
    challenges.create.mockRejectedValue(new Error('Connection terminated unexpectedly'));

    await expect(service.start(USER_ID, EMAIL)).rejects.toThrow('Connection terminated');
    expect(audit.challengeCreated).not.toHaveBeenCalled();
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

describe('LoginConfirmationService.confirm', () => {
  const ATTEMPT_ID = '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70';
  const SECRET = 'q3Zr1dC0b8yXnV6m2Lk9Pw4sT7aE5hJ0uF1gR2iO3pM';
  const pair = { accessToken: 'access', refreshToken: 'refresh' };
  const challenges = {
    findUserId: jest.fn(),
    findByIdWithLock: jest.fn(),
    consume: jest.fn(),
    incrementAttempts: jest.fn(),
  };
  const users = { findStatusByIdWithLock: jest.fn() };
  // The stored hash is `hmac(<secret>)`; matches() compares the same way.
  const secrets = {
    matches: jest.fn((secret: string, hash: string) => hash === `hmac(${secret})`),
  };
  const audit = {
    challengeConfirmed: jest.fn(),
    challengeRejected: jest.fn(),
    loginSucceeded: jest.fn(),
  };
  const tokens = { issuePair: jest.fn() };
  const service = new LoginConfirmationService(
    challenges as unknown as LoginChallengesRepository,
    users as unknown as UsersService,
    secrets as unknown as LoginConfirmationSecretService,
    {} as MailService,
    {} as LoginConfirmationSettings,
    audit as unknown as AuthAudit,
    tokens as unknown as TokenService,
  );

  const open = (fields: Partial<LoginChallenge> = {}): LoginChallenge =>
    attempt({
      id: ATTEMPT_ID,
      secretHash: 'hmac(004217)',
      attempts: 0,
      consumedAt: null,
      consumedReason: null,
      ...fields,
    });
  const byCode = (code = '004217') => ({ attemptId: ATTEMPT_ID, code });
  const byLink = (secret = SECRET) => ({ token: `${ATTEMPT_ID}.${secret}` });
  const ref = { userId: USER_ID, attemptId: ATTEMPT_ID, method: ConfirmationMethod.Otp };

  beforeEach(() => {
    jest.clearAllMocks();
    challenges.findUserId.mockResolvedValue(USER_ID);
    challenges.findByIdWithLock.mockResolvedValue(open());
    users.findStatusByIdWithLock.mockResolvedValue({ id: USER_ID, status: UserStatus.Active });
    tokens.issuePair.mockResolvedValue(pair);
  });

  it('the right code: the pair, the attempt consumed as confirmed, login logged', async () => {
    await expect(service.confirm(byCode())).resolves.toBe(pair);

    expect(tokens.issuePair).toHaveBeenCalledWith(USER_ID);
    expect(challenges.consume).toHaveBeenCalledWith(
      ATTEMPT_ID,
      LoginChallengeConsumedReason.Confirmed,
      expect.any(Date),
    );
    expect(audit.challengeConfirmed).toHaveBeenCalledWith(ref);
    expect(audit.loginSucceeded).toHaveBeenCalledWith(USER_ID);
  });

  it('the right link: the attempt is found by the id from the token, the secret is compared', async () => {
    challenges.findByIdWithLock.mockResolvedValue(
      open({ method: ConfirmationMethod.MagicLink, secretHash: `hmac(${SECRET})` }),
    );

    await expect(service.confirm(byLink())).resolves.toBe(pair);
    expect(challenges.findUserId).toHaveBeenCalledWith(ATTEMPT_ID);
    expect(secrets.matches).toHaveBeenCalledWith(SECRET, `hmac(${SECRET})`);
  });

  it('locks the user before the attempt', async () => {
    await service.confirm(byCode());

    expect(users.findStatusByIdWithLock.mock.invocationCallOrder[0]).toBeLessThan(
      challenges.findByIdWithLock.mock.invocationCallOrder[0],
    );
  });

  it('unknown attempt: 400 before any lock, logged with the id only', async () => {
    challenges.findUserId.mockResolvedValue(null);

    await expect(service.confirm(byCode())).rejects.toBeInstanceOf(InvalidConfirmationException);
    expect(users.findStatusByIdWithLock).not.toHaveBeenCalled();
    expect(audit.challengeRejected).toHaveBeenCalledWith('not_found', { attemptId: ATTEMPT_ID });
  });

  it.each([
    [
      'consumed',
      open({ consumedAt: new Date(), consumedReason: LoginChallengeConsumedReason.Confirmed }),
    ],
    ['method_mismatch', open({ method: ConfirmationMethod.MagicLink })],
    ['expired', open({ lastSentAt: secondsAgo(600) })],
  ])('%s: 400, the code is not counted, nothing is consumed', async (reason, challenge) => {
    challenges.findByIdWithLock.mockResolvedValue(challenge);

    await expect(service.confirm(byCode())).rejects.toBeInstanceOf(InvalidConfirmationException);
    expect(audit.challengeRejected).toHaveBeenCalledWith(reason, expect.anything());
    expect(challenges.incrementAttempts).not.toHaveBeenCalled();
    expect(challenges.consume).not.toHaveBeenCalled();
    expect(tokens.issuePair).not.toHaveBeenCalled();
  });

  it('exhausted earlier: 429 even with the right code', async () => {
    challenges.findByIdWithLock.mockResolvedValue(
      open({
        attempts: 5,
        consumedAt: new Date(),
        consumedReason: LoginChallengeConsumedReason.AttemptsExhausted,
      }),
    );

    await expect(service.confirm(byCode())).rejects.toBeInstanceOf(LoginAttemptsExhaustedException);
    expect(tokens.issuePair).not.toHaveBeenCalled();
  });

  it.each([
    ['blocked', { id: USER_ID, status: UserStatus.Pending }],
    ['deleted', null],
  ])('user %s: the login 401, the attempt consumed as user_inactive', async (_case, user) => {
    users.findStatusByIdWithLock.mockResolvedValue(user);

    await expect(service.confirm(byCode())).rejects.toBeInstanceOf(InvalidCredentialsException);
    expect(challenges.consume).toHaveBeenCalledWith(
      ATTEMPT_ID,
      LoginChallengeConsumedReason.UserInactive,
      expect.any(Date),
    );
    expect(audit.challengeRejected).toHaveBeenCalledWith('user_inactive', ref);
    expect(tokens.issuePair).not.toHaveBeenCalled();
  });

  it('a wrong code: 400 and one more attempt counted', async () => {
    await expect(service.confirm(byCode('000000'))).rejects.toBeInstanceOf(
      InvalidConfirmationException,
    );
    expect(challenges.incrementAttempts).toHaveBeenCalledWith(ATTEMPT_ID);
    expect(challenges.consume).not.toHaveBeenCalled();
    expect(audit.challengeRejected).toHaveBeenCalledWith('wrong_secret', ref);
  });

  it('the 5th wrong code: still 400, the attempt is consumed as attempts_exhausted', async () => {
    challenges.findByIdWithLock.mockResolvedValue(open({ attempts: 4 }));

    await expect(service.confirm(byCode('000000'))).rejects.toBeInstanceOf(
      InvalidConfirmationException,
    );
    expect(challenges.consume).toHaveBeenCalledWith(
      ATTEMPT_ID,
      LoginChallengeConsumedReason.AttemptsExhausted,
      expect.any(Date),
    );
    expect(audit.challengeRejected).toHaveBeenCalledWith('attempts_exhausted', ref);
  });

  it('the 5th try may still be right', async () => {
    challenges.findByIdWithLock.mockResolvedValue(open({ attempts: 4 }));

    await expect(service.confirm(byCode())).resolves.toBe(pair);
  });

  it('a wrong link: 400, link tries are not counted', async () => {
    challenges.findByIdWithLock.mockResolvedValue(
      open({ method: ConfirmationMethod.MagicLink, secretHash: `hmac(${SECRET})` }),
    );

    await expect(service.confirm(byLink('A'.repeat(43)))).rejects.toBeInstanceOf(
      InvalidConfirmationException,
    );
    expect(challenges.incrementAttempts).not.toHaveBeenCalled();
  });

  it('signing fails: the error goes up (rollback), the attempt is not consumed', async () => {
    tokens.issuePair.mockRejectedValue(new TokenSigningFailedException());

    await expect(service.confirm(byCode())).rejects.toBeInstanceOf(TokenSigningFailedException);
    expect(challenges.consume).not.toHaveBeenCalled();
    expect(audit.loginSucceeded).not.toHaveBeenCalled();
  });
});

describe('LoginConfirmationService.resend', () => {
  const ATTEMPT_ID = '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70';
  const challenges = {
    findUserId: jest.fn(),
    findByIdWithLock: jest.fn(),
    consume: jest.fn(),
    replaceSecret: jest.fn(),
  };
  const users = { findStatusByIdWithLock: jest.fn() };
  const secrets = { hash: jest.fn((secret: string) => `hmac(${secret})`) };
  const mail = { send: jest.fn<Promise<void>, [MailMessage]>() };
  const settings = { confirmUrl: 'http://localhost:5174/confirm-login' };
  const audit = {
    challengeResent: jest.fn(),
    challengeRejected: jest.fn(),
    challengeEmailFailed: jest.fn(),
  };
  const service = new LoginConfirmationService(
    challenges as unknown as LoginChallengesRepository,
    users as unknown as UsersService,
    secrets as unknown as LoginConfirmationSecretService,
    mail as unknown as MailService,
    settings as unknown as LoginConfirmationSettings,
    audit as unknown as AuthAudit,
    {} as TokenService,
  );

  const open = (fields: Partial<LoginChallenge> = {}): LoginChallenge =>
    attempt({
      id: ATTEMPT_ID,
      secretHash: 'hmac(old)',
      attempts: 3,
      lastSentAt: secondsAgo(61),
      consumedAt: null,
      consumedReason: null,
      ...fields,
    });
  const sentCode = (): string => /code: (\d{6})/.exec(mail.send.mock.calls[0][0].text)![1];

  beforeEach(() => {
    jest.clearAllMocks();
    challenges.findUserId.mockResolvedValue(USER_ID);
    challenges.findByIdWithLock.mockResolvedValue(open());
    users.findStatusByIdWithLock.mockResolvedValue({
      id: USER_ID,
      status: UserStatus.Active,
      email: EMAIL,
    });
    mail.send.mockResolvedValue(undefined);
  });

  it('after the pause: a new secret in the same attempt, the letter, the 202 body', async () => {
    const response = await service.resend(ATTEMPT_ID);

    expect(response).toMatchObject({
      method: ConfirmationMethod.Otp,
      attemptId: ATTEMPT_ID,
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
    expect(challenges.replaceSecret).toHaveBeenCalledWith(
      ATTEMPT_ID,
      `hmac(${sentCode()})`,
      expect.any(Date),
    );
    expect(mail.send).toHaveBeenCalledWith(expect.objectContaining({ to: EMAIL }));
    expect(audit.challengeResent).toHaveBeenCalledWith({
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      method: ConfirmationMethod.Otp,
    });
  });

  it("keeps the attempt's own method", async () => {
    challenges.findByIdWithLock.mockResolvedValue(open({ method: ConfirmationMethod.MagicLink }));

    await service.resend(ATTEMPT_ID);

    expect(mail.send.mock.calls[0][0].text).toContain(`#token=${ATTEMPT_ID}.`);
  });

  it('an expired attempt still gets a new letter', async () => {
    challenges.findByIdWithLock.mockResolvedValue(open({ lastSentAt: secondsAgo(3600) }));

    await expect(service.resend(ATTEMPT_ID)).resolves.toMatchObject({ attemptId: ATTEMPT_ID });
  });

  it('locks the user before the attempt', async () => {
    await service.resend(ATTEMPT_ID);

    expect(users.findStatusByIdWithLock.mock.invocationCallOrder[0]).toBeLessThan(
      challenges.findByIdWithLock.mock.invocationCallOrder[0],
    );
  });

  it('unknown attempt: 400 before any lock', async () => {
    challenges.findUserId.mockResolvedValue(null);

    await expect(service.resend(ATTEMPT_ID)).rejects.toBeInstanceOf(InvalidConfirmationException);
    expect(users.findStatusByIdWithLock).not.toHaveBeenCalled();
    expect(audit.challengeRejected).toHaveBeenCalledWith('not_found', { attemptId: ATTEMPT_ID });
  });

  it.each([
    [LoginChallengeConsumedReason.Confirmed, InvalidConfirmationException],
    [LoginChallengeConsumedReason.Replaced, InvalidConfirmationException],
    [LoginChallengeConsumedReason.UserInactive, InvalidConfirmationException],
    [LoginChallengeConsumedReason.AttemptsExhausted, LoginAttemptsExhaustedException],
  ])('consumed as %s: %p, no new secret, no letter', async (consumedReason, exception) => {
    challenges.findByIdWithLock.mockResolvedValue(open({ consumedAt: new Date(), consumedReason }));

    await expect(service.resend(ATTEMPT_ID)).rejects.toBeInstanceOf(exception);
    expect(challenges.replaceSecret).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it.each([
    ['blocked', { id: USER_ID, status: UserStatus.Pending, email: EMAIL }],
    ['deleted', null],
  ])(
    'user %s: the login 401, the attempt consumed as user_inactive, no letter',
    async (_case, user) => {
      users.findStatusByIdWithLock.mockResolvedValue(user);

      await expect(service.resend(ATTEMPT_ID)).rejects.toBeInstanceOf(InvalidCredentialsException);
      expect(challenges.consume).toHaveBeenCalledWith(
        ATTEMPT_ID,
        LoginChallengeConsumedReason.UserInactive,
        expect.any(Date),
      );
      expect(audit.challengeRejected).toHaveBeenCalledWith('user_inactive', expect.anything());
      expect(mail.send).not.toHaveBeenCalled();
    },
  );

  it('less than 60 s since the last letter: 429 with the seconds left, nothing written', async () => {
    challenges.findByIdWithLock.mockResolvedValue(open({ lastSentAt: secondsAgo(20) }));

    const error = await service.resend(ATTEMPT_ID).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ResendCooldownException);
    expect((error as ResendCooldownException).retryAfterSeconds).toBe(40);
    expect(challenges.replaceSecret).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('SMTP fails after COMMIT: 503 with the attempt and a full pause, the new hash stays', async () => {
    mail.send.mockRejectedValue(Object.assign(new Error('smtp down'), { code: 'ECONNECTION' }));

    const error = await service.resend(ATTEMPT_ID).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LoginConfirmationEmailNotSentException);
    expect((error as LoginConfirmationEmailNotSentException).getResponse()).toMatchObject({
      attemptId: ATTEMPT_ID,
      retryAfterSeconds: 60,
    });
    expect(challenges.replaceSecret).toHaveBeenCalled();
    expect(audit.challengeEmailFailed).toHaveBeenCalled();
  });
});
