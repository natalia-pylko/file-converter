import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { RetryAfterException } from '@/core/http/errors/retry-after.exception';
import { MailService } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { ConfirmationRequiredResponseDto } from '@/core/email-challenge/confirmation-required-response.dto';
import { PasswordService } from '@/modules/auth/password/password.service';
import { DefaultRoleAssigner } from '@/modules/rbac/bootstrap/default-role.assigner';
import { User } from '@/modules/users/user.entity';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { ConfirmationSecretService } from './email-confirmation/confirmation-secret.service';
import type { ConfirmBody } from './dto/confirm-body';
import { RegisterResponseDto } from './dto/register-response.dto';
import { EmailConfirmation } from './email-confirmation/email-confirmation.entity';
import { EmailConfirmationsService } from './email-confirmation/email-confirmations.service';
import { RegistrationService } from './registration.service';
import { RegistrationSettings } from './registration-settings';
import { MagicLinkStrategy } from './strategies/magic-link.strategy';
import { OtpStrategy } from './strategies/otp.strategy';

// Unit tests have no transactional context; the real wrapper is checked in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

describe('RegistrationService', () => {
  let service: RegistrationService;
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;

  const dto = { email: 'user@example.com', password: 'Secret123' };
  const user = { id: 'user-1', email: dto.email, status: UserStatus.Pending } as User;
  const confirmation = {
    id: 'attempt-1',
    userId: user.id,
    method: ConfirmationMethod.Otp,
    lastSentAt: new Date('2026-12-02T12:00:00Z'),
  } as EmailConfirmation;

  const usersService = { create: jest.fn(), activatePending: jest.fn(), findByEmail: jest.fn() };
  const passwordService = { hash: jest.fn() };
  const confirmationsService = {
    create: jest.fn(),
    resetCooldown: jest.fn(),
    findByIdWithLock: jest.fn(),
    findByLinkTokenWithLock: jest.fn(),
    incrementFailedAttempts: jest.fn(),
    markUsed: jest.fn(),
    findByUserIdWithLock: jest.fn(),
    replaceSecret: jest.fn(),
  };
  const secrets = { hash: jest.fn(), matches: jest.fn() };
  const defaultRole = { assign: jest.fn(), lockPolicy: jest.fn() };
  const mail = { send: jest.fn() };
  const settings = { confirmationEnabled: false, method: ConfirmationMethod.Otp };
  const letter = { to: dto.email, subject: 'Code', text: 'Your code: 123456' };
  const otp = {
    method: ConfirmationMethod.Otp,
    generateSecret: jest.fn(() => '123456'),
    buildEmail: jest.fn(() => letter),
  };
  const magicLink = {
    method: ConfirmationMethod.MagicLink,
    generateSecret: jest.fn(() => 'token-43-chars'),
    buildEmail: jest.fn(() => letter),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    passwordService.hash.mockResolvedValue('$argon2id$hash');
    secrets.hash.mockReturnValue('hmac-of-secret');
    usersService.create.mockImplementation((data: Partial<User>) => ({ ...data, id: user.id }));
    confirmationsService.create.mockResolvedValue(confirmation);
    mail.send.mockResolvedValue(undefined);
    settings.confirmationEnabled = false;
    settings.method = ConfirmationMethod.Otp;

    const moduleRef = await Test.createTestingModule({
      providers: [
        RegistrationService,
        { provide: UsersService, useValue: usersService },
        { provide: PasswordService, useValue: passwordService },
        { provide: EmailConfirmationsService, useValue: confirmationsService },
        { provide: ConfirmationSecretService, useValue: secrets },
        { provide: MailService, useValue: mail },
        { provide: RegistrationSettings, useValue: settings },
        { provide: DefaultRoleAssigner, useValue: defaultRole },
        { provide: OtpStrategy, useValue: otp },
        { provide: MagicLinkStrategy, useValue: magicLink },
      ],
    }).compile();

    service = moduleRef.get(RegistrationService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('confirmation off', () => {
    it('stores the hash (not the password) and creates an active user', async () => {
      await service.register(dto);

      expect(passwordService.hash).toHaveBeenCalledWith('Secret123');
      expect(usersService.create).toHaveBeenCalledWith({
        email: 'user@example.com',
        passwordHash: '$argon2id$hash',
        status: UserStatus.Active,
      });
      expect(defaultRole.assign).toHaveBeenCalledWith(user.id);
    });

    it('a failing role assignment fails the registration (same transaction)', async () => {
      defaultRole.assign.mockRejectedValueOnce(new Error('db down'));

      await expect(service.register(dto)).rejects.toThrow('db down');
    });

    it('returns only id, email and status, and sends no letter', async () => {
      usersService.create.mockResolvedValue({
        id: 'uuid-1',
        email: 'user@example.com',
        passwordHash: '$argon2id$hash',
        status: UserStatus.Active,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as User);

      const result = await service.register(dto);

      expect(result).toBeInstanceOf(RegisterResponseDto);
      expect(result).toEqual({ id: 'uuid-1', email: 'user@example.com', status: 'active' });
      expect(confirmationsService.create).not.toHaveBeenCalled();
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('lets 409 from UsersService through', async () => {
      usersService.create.mockRejectedValue(new ConflictException());

      await expect(service.register(dto)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('confirmation on', () => {
    beforeEach(() => {
      settings.confirmationEnabled = true;
    });

    it('creates a pending user and an attempt with the HMAC, not the secret', async () => {
      await service.register(dto);

      expect(usersService.create).toHaveBeenCalledWith({
        email: dto.email,
        passwordHash: '$argon2id$hash',
        status: UserStatus.Pending,
      });
      expect(defaultRole.assign).not.toHaveBeenCalled();
      expect(secrets.hash).toHaveBeenCalledWith('123456');
      expect(confirmationsService.create).toHaveBeenCalledWith(
        user.id,
        ConfirmationMethod.Otp,
        'hmac-of-secret',
        expect.any(Date),
      );
    });

    it('emails the secret to the user and returns 202 data without it', async () => {
      const result = await service.register(dto);

      expect(otp.buildEmail).toHaveBeenCalledWith(dto.email, '123456');
      expect(mail.send).toHaveBeenCalledWith(letter);
      expect(result).toBeInstanceOf(ConfirmationRequiredResponseDto);
      expect(result).toEqual({
        confirmationRequired: true,
        method: ConfirmationMethod.Otp,
        attemptId: 'attempt-1',
        expiresInSeconds: 600,
        resendAfterSeconds: 60,
      });
      expect(JSON.stringify(result)).not.toContain('123456');
    });

    it('uses the strategy chosen in settings', async () => {
      settings.method = ConfirmationMethod.MagicLink;

      await service.register(dto);

      expect(magicLink.generateSecret).toHaveBeenCalled();
      expect(otp.generateSecret).not.toHaveBeenCalled();
      expect(secrets.hash).toHaveBeenCalledWith('token-43-chars');
    });

    it('sends the letter only after both rows are created', async () => {
      await service.register(dto);

      const created = confirmationsService.create.mock.invocationCallOrder[0];
      const sent = mail.send.mock.invocationCallOrder[0];
      expect(created).toBeLessThan(sent);
    });

    it('does not send a letter when the email is taken', async () => {
      usersService.create.mockRejectedValue(new ConflictException());

      await expect(service.register(dto)).rejects.toBeInstanceOf(ConflictException);
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('letter failed: resets the cooldown and answers 503, rows stay', async () => {
      mail.send.mockRejectedValue(
        Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' }),
      );

      await expect(service.register(dto)).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(confirmationsService.resetCooldown).toHaveBeenCalledWith(
        'attempt-1',
        confirmation.lastSentAt,
      );
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ attemptId: 'attempt-1', errorCode: 'ECONNECTION' }),
      );
    });

    it('still answers 503 (not 500) when resetting the cooldown fails too', async () => {
      mail.send.mockRejectedValue(new Error('SMTP down'));
      confirmationsService.resetCooldown.mockRejectedValue(
        Object.assign(new Error('connection terminated'), { code: '57P01' }),
      );

      await expect(service.register(dto)).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenLastCalledWith(
        expect.objectContaining({ attemptId: 'attempt-1', errorCode: '57P01' }),
      );
    });

    it('never logs the secret, the email or the password', async () => {
      mail.send.mockRejectedValueOnce(new Error('rejected user@example.com'));
      await service.register(dto).catch(() => undefined);
      await service.register(dto);

      const logged = JSON.stringify([log.mock.calls, warn.mock.calls]);
      expect(logged).not.toContain('123456');
      expect(logged).not.toContain(dto.email);
      expect(logged).not.toContain(dto.password);
    });
  });

  describe('confirm', () => {
    const now = Date.now();
    const otpBody = { attemptId: 'attempt-1', code: '123456' };
    const linkBody = { token: 'token-43-chars' };
    const activeUser = { ...user, status: UserStatus.Active } as User;

    /** A pending OTP attempt; override fields per case. */
    const attempt = (fields: Partial<EmailConfirmation> = {}): EmailConfirmation =>
      ({
        id: 'attempt-1',
        userId: user.id,
        method: ConfirmationMethod.Otp,
        secretHash: 'stored-hmac',
        attempts: 0,
        expiresAt: new Date(now + 60_000),
        usedAt: null,
        ...fields,
      }) as EmailConfirmation;

    beforeEach(() => {
      confirmationsService.findByIdWithLock.mockResolvedValue(attempt());
      secrets.matches.mockReturnValue(true);
      usersService.activatePending.mockResolvedValue(activeUser);
    });

    const expectInvalid = async (body: ConfirmBody = otpBody): Promise<void> => {
      await expect(service.confirm(body)).rejects.toBeInstanceOf(BadRequestException);
      expect(confirmationsService.markUsed).not.toHaveBeenCalled();
      expect(usersService.activatePending).not.toHaveBeenCalled();
      expect(defaultRole.assign).not.toHaveBeenCalled();
      expect(defaultRole.lockPolicy).not.toHaveBeenCalled();
    };

    it('right code: marks the attempt used, activates the user, returns id/email/status', async () => {
      const result = await service.confirm(otpBody);

      expect(confirmationsService.findByIdWithLock).toHaveBeenCalledWith('attempt-1');
      expect(secrets.matches).toHaveBeenCalledWith('123456', 'stored-hmac');
      expect(confirmationsService.markUsed).toHaveBeenCalledWith('attempt-1', expect.any(Date));
      expect(usersService.activatePending).toHaveBeenCalledWith(user.id);
      expect(defaultRole.assign).toHaveBeenCalledWith(user.id);
      expect(result).toBeInstanceOf(RegisterResponseDto);
      expect(result).toEqual({ id: user.id, email: dto.email, status: 'active' });
    });

    it('right code: locks the policy before the user row is touched (no deadlock with blocking)', async () => {
      const order: string[] = [];
      defaultRole.lockPolicy.mockImplementation(() => order.push('policy'));
      usersService.activatePending.mockImplementation(() => {
        order.push('user');
        return Promise.resolve(activeUser);
      });

      await service.confirm(otpBody);

      expect(order).toEqual(['policy', 'user']);
    });

    it('right code, but the user is no longer pending → 400: the attempt is used, no role', async () => {
      usersService.activatePending.mockResolvedValue(null);

      await expect(service.confirm(otpBody)).rejects.toBeInstanceOf(BadRequestException);

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'user_not_pending', attemptId: 'attempt-1' }),
      );

      expect(confirmationsService.markUsed).toHaveBeenCalledWith('attempt-1', expect.any(Date));
      expect(defaultRole.assign).not.toHaveBeenCalled();
    });

    it('magic link: looks the attempt up by the HMAC of the token', async () => {
      confirmationsService.findByLinkTokenWithLock.mockResolvedValue(
        attempt({ method: ConfirmationMethod.MagicLink }),
      );

      await service.confirm(linkBody);

      expect(secrets.hash).toHaveBeenCalledWith('token-43-chars');
      expect(confirmationsService.findByLinkTokenWithLock).toHaveBeenCalledWith('hmac-of-secret');
      expect(confirmationsService.findByIdWithLock).not.toHaveBeenCalled();
      expect(usersService.activatePending).toHaveBeenCalledWith(user.id);
    });

    it('unknown attempt or token → 400', async () => {
      confirmationsService.findByIdWithLock.mockResolvedValue(null);
      confirmationsService.findByLinkTokenWithLock.mockResolvedValue(null);

      await expectInvalid(otpBody);
      await expectInvalid(linkBody);

      // OTP: the client's attemptId is logged; link: no id and never the token.
      expect(warn).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ reason: 'not_found', attemptId: 'attempt-1' }),
      );
      expect(warn).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ reason: 'not_found', attemptId: undefined }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain(linkBody.token);
    });

    it('already used attempt → 400 (a token works once)', async () => {
      confirmationsService.findByIdWithLock.mockResolvedValue(attempt({ usedAt: new Date() }));

      await expectInvalid();
    });

    it('a code for a magic-link attempt → 400 (the method stored in the attempt decides)', async () => {
      confirmationsService.findByIdWithLock.mockResolvedValue(
        attempt({ method: ConfirmationMethod.MagicLink }),
      );

      await expectInvalid();
    });

    it('expired → 400 and the counter does not grow', async () => {
      confirmationsService.findByIdWithLock.mockResolvedValue(
        attempt({ expiresAt: new Date(now - 1) }),
      );

      await expectInvalid();
      expect(confirmationsService.incrementFailedAttempts).not.toHaveBeenCalled();
    });

    it('expiry is checked with the time after the row lock, not the arrival time', async () => {
      jest.useFakeTimers({ now });
      try {
        const expiresAt = new Date(now + 1_000);
        // The lock is granted only after the attempt has expired (a parallel confirm held it).
        confirmationsService.findByIdWithLock.mockImplementation(() => {
          jest.setSystemTime(expiresAt.getTime() + 1);
          return Promise.resolve(attempt({ expiresAt }));
        });

        await expectInvalid();
        expect(warn).toHaveBeenCalledWith(expect.objectContaining({ reason: 'expired' }));
      } finally {
        jest.useRealTimers();
      }
    });

    it('wrong code → counts the failure, 400', async () => {
      secrets.matches.mockReturnValue(false);

      await expectInvalid();
      expect(confirmationsService.incrementFailedAttempts).toHaveBeenCalledWith('attempt-1');
    });

    it('the 5th entry may still be right (4 failures so far)', async () => {
      confirmationsService.findByIdWithLock.mockResolvedValue(attempt({ attempts: 4 }));

      await expect(service.confirm(otpBody)).resolves.toMatchObject({ status: 'active' });
    });

    it('the 5th wrong entry is an ordinary 400 that uses up the attempt', async () => {
      confirmationsService.findByIdWithLock.mockResolvedValue(attempt({ attempts: 4 }));
      secrets.matches.mockReturnValue(false);

      await expectInvalid();
      expect(confirmationsService.incrementFailedAttempts).toHaveBeenCalledWith('attempt-1');
    });

    it('after 5 wrong entries even the right code → 429, nothing is counted', async () => {
      confirmationsService.findByIdWithLock.mockResolvedValue(attempt({ attempts: 5 }));

      const error = await service.confirm(otpBody).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(secrets.matches).not.toHaveBeenCalled();
      expect(confirmationsService.incrementFailedAttempts).not.toHaveBeenCalled();
      expect(usersService.activatePending).not.toHaveBeenCalled();
    });

    it('a used attempt stays 400 even with 5 failures (used wins over exhausted)', async () => {
      confirmationsService.findByIdWithLock.mockResolvedValue(
        attempt({ attempts: 5, usedAt: new Date() }),
      );

      await expectInvalid();
    });

    it('logs the outcome with ids and reason only, never the code or token', async () => {
      secrets.matches.mockReturnValueOnce(false);
      await service.confirm(otpBody).catch(() => undefined);
      await service.confirm(otpBody);

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ attemptId: 'attempt-1', reason: 'wrong_code' }),
      );
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ userId: user.id, attemptId: 'attempt-1' }),
      );
      const logged = JSON.stringify([log.mock.calls, warn.mock.calls]);
      expect(logged).not.toContain('123456');
      expect(logged).not.toContain(dto.email);
    });
  });

  describe('resend', () => {
    const now = Date.now();
    const resendDto = { email: dto.email };

    /** A pending attempt whose last letter went out 61 s ago (cooldown over). */
    const pendingAttempt = (fields: Partial<EmailConfirmation> = {}): EmailConfirmation =>
      ({
        id: 'attempt-1',
        userId: user.id,
        method: ConfirmationMethod.Otp,
        attempts: 5,
        lastSentAt: new Date(now - 61_000),
        usedAt: null,
        ...fields,
      }) as EmailConfirmation;

    beforeEach(() => {
      usersService.findByEmail.mockResolvedValue(user);
      confirmationsService.findByUserIdWithLock.mockResolvedValue(pendingAttempt());
      confirmationsService.replaceSecret.mockImplementation(
        (c: EmailConfirmation, secretHash: string, at: Date) =>
          Promise.resolve({ ...c, secretHash, attempts: 0, lastSentAt: at }),
      );
    });

    const expectNoPending = async (): Promise<void> => {
      const error = await service.resend(resendDto).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe('No pending confirmation for this email');
      expect(confirmationsService.replaceSecret).not.toHaveBeenCalled();
      expect(mail.send).not.toHaveBeenCalled();
    };

    it('replaces the secret of the same attempt, sends it, answers 202 with the same attemptId', async () => {
      const result = await service.resend(resendDto);

      expect(usersService.findByEmail).toHaveBeenCalledWith(dto.email);
      expect(confirmationsService.findByUserIdWithLock).toHaveBeenCalledWith(user.id);
      expect(secrets.hash).toHaveBeenCalledWith('123456');
      expect(confirmationsService.replaceSecret).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'attempt-1' }),
        'hmac-of-secret',
        expect.any(Date),
      );
      expect(otp.buildEmail).toHaveBeenCalledWith(dto.email, '123456');
      expect(mail.send).toHaveBeenCalledWith(letter);
      expect(result).toBeInstanceOf(ConfirmationRequiredResponseDto);
      expect(result).toMatchObject({ attemptId: 'attempt-1', method: ConfirmationMethod.Otp });
    });

    it('uses the method of the attempt, not the current setting', async () => {
      settings.method = ConfirmationMethod.Otp;
      confirmationsService.findByUserIdWithLock.mockResolvedValue(
        pendingAttempt({ method: ConfirmationMethod.MagicLink }),
      );

      const result = await service.resend(resendDto);

      expect(magicLink.generateSecret).toHaveBeenCalled();
      expect(otp.generateSecret).not.toHaveBeenCalled();
      expect(result.method).toBe(ConfirmationMethod.MagicLink);
    });

    it('unknown email → 400, logged as unknown_email', async () => {
      usersService.findByEmail.mockResolvedValue(null);

      await expectNoPending();
      expect(confirmationsService.findByUserIdWithLock).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ reason: 'unknown_email' }));
    });

    it('active user → the same 400, logged as not_pending with the userId', async () => {
      usersService.findByEmail.mockResolvedValue({ ...user, status: UserStatus.Active });

      await expectNoPending();
      expect(confirmationsService.findByUserIdWithLock).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'not_pending', userId: user.id }),
      );
    });

    it('attempt used by a parallel confirm → 400', async () => {
      confirmationsService.findByUserIdWithLock.mockResolvedValue(
        pendingAttempt({ usedAt: new Date() }),
      );

      await expectNoPending();
    });

    it('less than 60 s since the last letter → 429 with the seconds left, secret not replaced', async () => {
      confirmationsService.findByUserIdWithLock.mockResolvedValue(
        pendingAttempt({ lastSentAt: new Date(Date.now() - 20_000) }),
      );

      const error = await service.resend(resendDto).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(RetryAfterException);
      expect((error as RetryAfterException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect((error as RetryAfterException).retryAfterSeconds).toBeGreaterThanOrEqual(39);
      expect((error as RetryAfterException).retryAfterSeconds).toBeLessThanOrEqual(40);
      expect(confirmationsService.replaceSecret).not.toHaveBeenCalled();
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('the last send failed (lastSentAt NULL) → resend at once', async () => {
      confirmationsService.findByUserIdWithLock.mockResolvedValue(
        pendingAttempt({ lastSentAt: null }),
      );

      await expect(service.resend(resendDto)).resolves.toBeInstanceOf(
        ConfirmationRequiredResponseDto,
      );
    });

    it('the letter fails → 503, resets its own fresh cooldown (not the old lastSentAt)', async () => {
      mail.send.mockRejectedValue(new Error('SMTP down'));

      await expect(service.resend(resendDto)).rejects.toBeInstanceOf(ServiceUnavailableException);

      const [, , sentAt] = confirmationsService.replaceSecret.mock.calls[0] as [
        unknown,
        unknown,
        Date,
      ];
      expect(sentAt.getTime()).toBeGreaterThan(now - 61_000);
      expect(confirmationsService.resetCooldown).toHaveBeenCalledWith('attempt-1', sentAt);
    });

    it('the unknown-email log line has no "undefined" in it', async () => {
      usersService.findByEmail.mockResolvedValue(null);

      await service.resend(resendDto).catch(() => undefined);

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Resend rejected: unknown email' }),
      );
    });

    it('logs ids only: never the email or the new secret', async () => {
      await service.resend(resendDto);
      usersService.findByEmail.mockResolvedValue(null);
      await service.resend(resendDto).catch(() => undefined);

      const logged = JSON.stringify([log.mock.calls, warn.mock.calls]);
      expect(logged).not.toContain(dto.email);
      expect(logged).not.toContain('123456');
    });
  });
});
