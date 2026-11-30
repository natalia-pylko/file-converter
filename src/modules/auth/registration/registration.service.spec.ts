import { ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { PasswordService } from '@/modules/auth/password/password.service';
import { User } from '@/modules/users/user.entity';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { RegisterResponseDto } from './dto/register-response.dto';
import { RegistrationService } from './registration.service';

describe('RegistrationService', () => {
  let service: RegistrationService;

  const usersService = { create: jest.fn() };
  const passwordService = { hash: jest.fn() };
  const dto = { email: 'user@example.com', password: 'Secret123' };

  beforeEach(async () => {
    jest.clearAllMocks();
    passwordService.hash.mockResolvedValue('$argon2id$hash');

    const moduleRef = await Test.createTestingModule({
      providers: [
        RegistrationService,
        { provide: UsersService, useValue: usersService },
        { provide: PasswordService, useValue: passwordService },
      ],
    }).compile();

    service = moduleRef.get(RegistrationService);
  });

  it('stores the hash (not the password) and creates an active user', async () => {
    usersService.create.mockImplementation((data: Partial<User>) => ({ ...data, id: 'uuid-1' }));

    await service.register(dto);

    expect(passwordService.hash).toHaveBeenCalledWith('Secret123');
    expect(usersService.create).toHaveBeenCalledWith({
      email: 'user@example.com',
      passwordHash: '$argon2id$hash',
      status: UserStatus.Active,
    });
  });

  it('returns only id, email and status', async () => {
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
  });

  it('lets 409 from UsersService through', async () => {
    usersService.create.mockRejectedValue(new ConflictException());

    await expect(service.register(dto)).rejects.toBeInstanceOf(ConflictException);
  });
});
