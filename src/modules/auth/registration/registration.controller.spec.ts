import { Test } from '@nestjs/testing';
import { FastifyReply } from 'fastify';

import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { ConfirmationRequiredResponseDto } from '@/modules/auth/email-challenge/confirmation-required-response.dto';
import { UserStatus } from '@/modules/users/user-status.enum';

import { RegisterResponseDto } from './dto/register-response.dto';
import { RegistrationController } from './registration.controller';
import { RegistrationService } from './registration.service';

describe('RegistrationController', () => {
  let controller: RegistrationController;

  const registrationService = { register: jest.fn(), confirm: jest.fn(), resend: jest.fn() };
  const reply = { status: jest.fn() };
  const dto = { email: 'user@example.com', password: 'Secret123' };

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef = await Test.createTestingModule({
      controllers: [RegistrationController],
      providers: [{ provide: RegistrationService, useValue: registrationService }],
    }).compile();

    controller = moduleRef.get(RegistrationController);
  });

  const call = () => controller.register(dto, reply as unknown as FastifyReply);

  it('passes the validated DTO to RegistrationService and keeps 201 for an active user', async () => {
    const response = Object.assign(new RegisterResponseDto(), {
      id: 'uuid-1',
      email: dto.email,
      status: UserStatus.Active,
    });
    registrationService.register.mockResolvedValue(response);

    await expect(call()).resolves.toBe(response);
    expect(registrationService.register).toHaveBeenCalledWith(dto);
    expect(reply.status).not.toHaveBeenCalled();
  });

  it('answers 202 when a confirmation letter was sent', async () => {
    const response = Object.assign(new ConfirmationRequiredResponseDto(), {
      confirmationRequired: true,
      method: ConfirmationMethod.Otp,
      attemptId: 'attempt-1',
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
    registrationService.register.mockResolvedValue(response);

    await expect(call()).resolves.toBe(response);
    expect(reply.status).toHaveBeenCalledWith(202);
  });

  it('confirm passes the parsed body to RegistrationService and returns its result', async () => {
    const body = { attemptId: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70', code: '004217' };
    const response = { id: 'uuid-1', email: dto.email, status: UserStatus.Active };
    registrationService.confirm.mockResolvedValue(response);

    await expect(controller.confirm(body)).resolves.toBe(response);
    expect(registrationService.confirm).toHaveBeenCalledWith(body);
  });

  it('resend passes the DTO to RegistrationService and returns its result', async () => {
    const response = new ConfirmationRequiredResponseDto();
    registrationService.resend.mockResolvedValue(response);

    await expect(controller.resend({ email: dto.email })).resolves.toBe(response);
    expect(registrationService.resend).toHaveBeenCalledWith({ email: dto.email });
  });
});
