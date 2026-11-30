import { ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { MailService } from '@/core/mail/mail.service';
import { PasswordService } from '@/modules/auth/password/password.service';
import { User } from '@/modules/users/user.entity';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { ConfirmationMethod } from './confirmation-method.enum';
import { ConfirmationSecretService } from './confirmation-secret.service';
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

  const usersService = { create: jest.fn() };
  const passwordService = { hash: jest.fn() };
  const challengesService = { create: jest.fn(), releaseSendSlot: jest.fn() };
  const secrets = { hash: jest.fn() };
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
});
