import { ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';

import { PG_UNIQUE_VIOLATION } from '@/core/database/postgres-errors';

import { User, USERS_EMAIL_UNIQUE } from './user.entity';
import { UserStatus } from './user-status.enum';
import { CreateUserData, UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;

  const repository = {
    create: jest.fn((data: CreateUserData) => ({ ...data }) as User),
    save: jest.fn(),
  };

  const data: CreateUserData = {
    email: 'user@example.com',
    passwordHash: '$argon2id$hash',
    status: UserStatus.Active,
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef = await Test.createTestingModule({
      providers: [UsersService, { provide: getRepositoryToken(User), useValue: repository }],
    }).compile();

    service = moduleRef.get(UsersService);
  });

  it('saves and returns the new user', async () => {
    const saved = { ...data, id: 'uuid-1' } as User;
    repository.save.mockResolvedValue(saved);

    await expect(service.create(data)).resolves.toBe(saved);
    expect(repository.create).toHaveBeenCalledWith(data);
  });

  it('turns a duplicate email into 409 Conflict', async () => {
    const driverError = Object.assign(new Error('duplicate key'), {
      code: PG_UNIQUE_VIOLATION,
      constraint: USERS_EMAIL_UNIQUE,
    });
    repository.save.mockRejectedValue(new QueryFailedError('INSERT', [], driverError));

    await expect(service.create(data)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rethrows any other error unchanged', async () => {
    const error = new Error('connection lost');
    repository.save.mockRejectedValue(error);

    await expect(service.create(data)).rejects.toBe(error);
  });
});
