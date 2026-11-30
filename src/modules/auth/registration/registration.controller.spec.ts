import { Test } from '@nestjs/testing';

import { UserStatus } from '@/modules/users/user-status.enum';

import { RegistrationController } from './registration.controller';
import { RegistrationService } from './registration.service';

describe('RegistrationController', () => {
  let controller: RegistrationController;

  const registrationService = { register: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef = await Test.createTestingModule({
      controllers: [RegistrationController],
      providers: [{ provide: RegistrationService, useValue: registrationService }],
    }).compile();

    controller = moduleRef.get(RegistrationController);
  });

  it('register passes the validated DTO to RegistrationService and returns its result', async () => {
    const dto = { email: 'user@example.com', password: 'Secret123' };
    const response = { id: 'uuid-1', email: dto.email, status: UserStatus.Active };
    registrationService.register.mockResolvedValue(response);

    await expect(controller.register(dto)).resolves.toBe(response);
    expect(registrationService.register).toHaveBeenCalledWith(dto);
  });
});
