import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { MailService } from '@/core/mail/mail.service';
import { PasswordService } from '@/modules/auth/password/password.service';
import { User } from '@/modules/users/user.entity';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { ConfirmationMethod } from './confirmation-method.enum';
import { ConfirmationSecretService } from './confirmation-secret.service';
import type { ConfirmBody } from './dto/confirm-body.pipe';
import { ConfirmationRequiredResponseDto } from './dto/confirmation-required-response.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { RegistrationChallenge } from './registration-challenge.entity';
import { RegistrationChallengesService } from './registration-challenges.service';
import { RegistrationService } from './registration.service';
import { RegistrationSettings } from './registration-settings';
import { MagicLinkStrategy } from './strategies/magic-link.strategy';
import { OtpStrategy } from './strategies/otp.strategy';

// Unit tests have no transactional context; the real wrapper is checked in e2e.
jest.mock('typeorm-transactional', () => ({
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

describe('RegistrationService', () => {
  let service: RegistrationService;
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;

  const dto = { email: 'user@example.com', password: 'Secret123' };
  const user = { id: 'user-1', email: dto.email, status: UserStatus.Pending } as User;
  const challenge = {
    id: 'attempt-1',
    userId: user.id,
    method: ConfirmationMethod.Otp,
  } as RegistrationChallenge;

  const usersService = { create: jest.fn(), activate: jest.fn() };
  const passwordService = { hash: jest.fn() };
  const challengesService = {
    create: jest.fn(),
    releaseSendSlot: jest.fn(),
    findByIdForUpdate: jest.fn(),
    findByHashForUpdate: jest.fn(),
    recordFailure: jest.fn(),
    consume: jest.fn(),
  };
  const secrets = { hash: jest.fn(), matches: jest.fn() };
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
    challengesService.create.mockResolvedValue(challenge);
    mail.send.mockResolvedValue(undefined);
    settings.confirmationEnabled = false;
    settings.method = ConfirmationMethod.Otp;

    const moduleRef = await Test.createTestingModule({
      providers: [
        RegistrationService,
        { provide: UsersService, useValue: usersService },
        { provide: PasswordService, useValue: passwordService },
        { provide: RegistrationChallengesService, useValue: challengesService },
        { provide: ConfirmationSecretService, useValue: secrets },
        { provide: MailService, useValue: mail },
        { provide: RegistrationSettings, useValue: settings },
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
      expect(challengesService.create).not.toHaveBeenCalled();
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
      expect(secrets.hash).toHaveBeenCalledWith('123456');
      expect(challengesService.create).toHaveBeenCalledWith(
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

      const created = challengesService.create.mock.invocationCallOrder[0];
      const sent = mail.send.mock.invocationCallOrder[0];
      expect(created).toBeLessThan(sent);
    });

    it('does not send a letter when the email is taken', async () => {
      usersService.create.mockRejectedValue(new ConflictException());

      await expect(service.register(dto)).rejects.toBeInstanceOf(ConflictException);
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('letter failed: frees the send slot and answers 503, rows stay', async () => {
      mail.send.mockRejectedValue(
        Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNECTION' }),
      );

      await expect(service.register(dto)).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(challengesService.releaseSendSlot).toHaveBeenCalledWith('attempt-1');
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ attemptId: 'attempt-1', errorCode: 'ECONNECTION' }),
      );
    });

    it('still answers 503 (not 500) when releasing the send slot fails too', async () => {
      mail.send.mockRejectedValue(new Error('SMTP down'));
      challengesService.releaseSendSlot.mockRejectedValue(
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
    const attempt = (fields: Partial<RegistrationChallenge> = {}): RegistrationChallenge =>
      ({
        id: 'attempt-1',
        userId: user.id,
        method: ConfirmationMethod.Otp,
        secretHash: 'stored-hmac',
        attempts: 0,
        expiresAt: new Date(now + 60_000),
        consumedAt: null,
        ...fields,
      }) as RegistrationChallenge;

    beforeEach(() => {
      challengesService.findByIdForUpdate.mockResolvedValue(attempt());
      secrets.matches.mockReturnValue(true);
      usersService.activate.mockResolvedValue(activeUser);
    });

    const expectInvalid = async (body: ConfirmBody = otpBody): Promise<void> => {
      await expect(service.confirm(body)).rejects.toBeInstanceOf(BadRequestException);
      expect(challengesService.consume).not.toHaveBeenCalled();
      expect(usersService.activate).not.toHaveBeenCalled();
    };

    it('right code: consumes the attempt, activates the user, returns id/email/status', async () => {
      const result = await service.confirm(otpBody);

      expect(challengesService.findByIdForUpdate).toHaveBeenCalledWith('attempt-1');
      expect(secrets.matches).toHaveBeenCalledWith('123456', 'stored-hmac');
      expect(challengesService.consume).toHaveBeenCalledWith('attempt-1', expect.any(Date));
      expect(usersService.activate).toHaveBeenCalledWith(user.id);
      expect(result).toBeInstanceOf(RegisterResponseDto);
      expect(result).toEqual({ id: user.id, email: dto.email, status: 'active' });
    });

    it('magic link: looks the attempt up by the HMAC of the token', async () => {
      challengesService.findByHashForUpdate.mockResolvedValue(
        attempt({ method: ConfirmationMethod.MagicLink }),
      );

      await service.confirm(linkBody);

      expect(secrets.hash).toHaveBeenCalledWith('token-43-chars');
      expect(challengesService.findByHashForUpdate).toHaveBeenCalledWith('hmac-of-secret');
      expect(challengesService.findByIdForUpdate).not.toHaveBeenCalled();
      expect(usersService.activate).toHaveBeenCalledWith(user.id);
    });

    it('unknown attempt or token → 400', async () => {
      challengesService.findByIdForUpdate.mockResolvedValue(null);
      challengesService.findByHashForUpdate.mockResolvedValue(null);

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
      challengesService.findByIdForUpdate.mockResolvedValue(attempt({ consumedAt: new Date() }));

      await expectInvalid();
    });

    it('a code for a magic-link attempt → 400 (the method stored in the attempt decides)', async () => {
      challengesService.findByIdForUpdate.mockResolvedValue(
        attempt({ method: ConfirmationMethod.MagicLink }),
      );

      await expectInvalid();
    });

    it('expired → 400 and the counter does not grow', async () => {
      challengesService.findByIdForUpdate.mockResolvedValue(
        attempt({ expiresAt: new Date(now - 1) }),
      );

      await expectInvalid();
      expect(challengesService.recordFailure).not.toHaveBeenCalled();
    });

    it('expiry is checked with the time after the row lock, not the arrival time', async () => {
      jest.useFakeTimers({ now });
      try {
        const expiresAt = new Date(now + 1_000);
        // The lock is granted only after the attempt has expired (a parallel confirm held it).
        challengesService.findByIdForUpdate.mockImplementation(() => {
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
      expect(challengesService.recordFailure).toHaveBeenCalledWith('attempt-1');
    });

    it('the 5th entry may still be right (4 failures so far)', async () => {
      challengesService.findByIdForUpdate.mockResolvedValue(attempt({ attempts: 4 }));

      await expect(service.confirm(otpBody)).resolves.toMatchObject({ status: 'active' });
    });

    it('the 5th wrong entry is an ordinary 400 that uses up the attempt', async () => {
      challengesService.findByIdForUpdate.mockResolvedValue(attempt({ attempts: 4 }));
      secrets.matches.mockReturnValue(false);

      await expectInvalid();
      expect(challengesService.recordFailure).toHaveBeenCalledWith('attempt-1');
    });

    it('after 5 wrong entries even the right code → 429, nothing is counted', async () => {
      challengesService.findByIdForUpdate.mockResolvedValue(attempt({ attempts: 5 }));

      const error = await service.confirm(otpBody).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(secrets.matches).not.toHaveBeenCalled();
      expect(challengesService.recordFailure).not.toHaveBeenCalled();
      expect(usersService.activate).not.toHaveBeenCalled();
    });

    it('a used attempt stays 400 even with 5 failures (used wins over exhausted)', async () => {
      challengesService.findByIdForUpdate.mockResolvedValue(
        attempt({ attempts: 5, consumedAt: new Date() }),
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
});
