import { ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';

import { PG_UNIQUE_VIOLATION } from '@/core/database/postgres-errors';

import { User, USERS_EMAIL_UNIQUE } from './user.entity';
import { UserStatus } from './user-status.enum';
import { EmailTakenException } from './users.exceptions';
import { CreateUserData, UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;

  const repository = {
    create: jest.fn((data: CreateUserData) => ({ ...data }) as User),
    save: jest.fn(),
    findOneBy: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    findOneByOrFail: jest.fn(),
    existsBy: jest.fn(),
    // Nested transaction of changeEmail: the callback gets a manager of the same query runner.
    manager: { transaction: jest.fn() },
  };
  const savepointUpdate = jest.fn();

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

  describe('findByEmail', () => {
    it('looks the user up by the exact (already normalized) email', async () => {
      const user = { ...data, id: 'uuid-1' } as User;
      repository.findOneBy.mockResolvedValue(user);

      await expect(service.findByEmail('user@example.com')).resolves.toBe(user);
      expect(repository.findOneBy).toHaveBeenCalledWith({ email: 'user@example.com' });
    });

    it('returns null when there is no such user', async () => {
      repository.findOneBy.mockResolvedValue(null);

      await expect(service.findByEmail('nobody@example.com')).resolves.toBeNull();
    });
  });

  describe('changeEmail', () => {
    const id = 'uuid-1';

    beforeEach(() => {
      repository.manager.transaction.mockImplementation(
        (work: (manager: { update: jest.Mock }) => Promise<unknown>) =>
          work({ update: savepointUpdate }),
      );
    });

    it('one UPDATE of the email only, inside a nested transaction (savepoint)', async () => {
      savepointUpdate.mockResolvedValue({ affected: 1 });

      await service.changeEmail(id, 'new@example.com');

      expect(repository.manager.transaction).toHaveBeenCalledTimes(1);
      expect(savepointUpdate).toHaveBeenCalledWith(User, { id }, { email: 'new@example.com' });
    });

    it('a taken email (UNIQUE) is EmailTakenException, other errors pass through', async () => {
      const driverError = Object.assign(new Error('duplicate key'), {
        code: PG_UNIQUE_VIOLATION,
        constraint: USERS_EMAIL_UNIQUE,
      });
      savepointUpdate.mockRejectedValueOnce(new QueryFailedError('UPDATE', [], driverError));
      await expect(service.changeEmail(id, 'taken@x.co')).rejects.toBeInstanceOf(
        EmailTakenException,
      );

      const error = new Error('connection lost');
      savepointUpdate.mockRejectedValueOnce(error);
      await expect(service.changeEmail(id, 'a@b.co')).rejects.toBe(error);
    });
  });

  describe('isEmailTaken', () => {
    it.each([true, false])(
      'answers whether a row with the exact email exists: %s',
      async (taken) => {
        repository.existsBy.mockResolvedValue(taken);

        await expect(service.isEmailTaken('user@example.com')).resolves.toBe(taken);
        expect(repository.existsBy).toHaveBeenCalledWith({ email: 'user@example.com' });
      },
    );
  });

  describe('activatePending', () => {
    it('sets status active for a pending user with the given id and returns the updated user', async () => {
      const active = { ...data, id: 'uuid-1', status: UserStatus.Active } as User;
      repository.update.mockResolvedValue({ affected: 1 });
      repository.findOneByOrFail.mockResolvedValue(active);

      await expect(service.activatePending('uuid-1')).resolves.toBe(active);

      expect(repository.update).toHaveBeenCalledWith(
        { id: 'uuid-1', status: UserStatus.Pending },
        { status: UserStatus.Active },
      );
      expect(repository.findOneByOrFail).toHaveBeenCalledWith({ id: 'uuid-1' });
    });

    it('returns null when the user is not pending', async () => {
      repository.update.mockResolvedValue({ affected: 0 });
      repository.findOneByOrFail.mockResolvedValue({ ...data, id: 'uuid-1' } as User);

      await expect(service.activatePending('uuid-1')).resolves.toBeNull();
    });
  });

  describe('profile reads', () => {
    const id = '0b9f6c1e-3d2a-4f5b-8c7d-1e2f3a4b5c6d';

    it('findProfileById selects the seven profile columns, photoKey included', async () => {
      repository.findOne.mockResolvedValue({ id });

      await expect(service.findProfileById(id)).resolves.toEqual({ id });
      expect(repository.findOne).toHaveBeenCalledWith({
        where: { id },
        select: {
          id: true,
          email: true,
          displayName: true,
          photoKey: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    });

    it('findPhotoRefById selects only id, status and photoKey', async () => {
      repository.findOne.mockResolvedValue(null);

      await expect(service.findPhotoRefById(id)).resolves.toBeNull();
      expect(repository.findOne).toHaveBeenCalledWith({
        where: { id },
        select: { id: true, status: true, photoKey: true },
      });
    });

    it.each(['', 'abc', '1', "1' OR '1'='1", 'user_01-x', '../etc'])(
      'a non-UUID id %j is no user and makes no query',
      async (bad) => {
        await expect(service.findProfileById(bad)).resolves.toBeNull();
        await expect(service.findPhotoRefById(bad)).resolves.toBeNull();
        await expect(service.findStatusById(bad)).resolves.toBeNull();
        expect(repository.findOne).not.toHaveBeenCalled();
      },
    );

    it('findProfileByIdWithLock reads the same columns FOR UPDATE, and no query for a non-UUID', async () => {
      repository.findOne.mockResolvedValue({ id });

      await expect(service.findProfileByIdWithLock(id)).resolves.toEqual({ id });
      expect(repository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id },
          lock: { mode: 'pessimistic_write' },
          select: expect.objectContaining({
            email: true,
            photoKey: true,
            updatedAt: true,
          }) as object,
        }),
      );

      repository.findOne.mockClear();
      await expect(service.findProfileByIdWithLock('abc')).resolves.toBeNull();
      expect(repository.findOne).not.toHaveBeenCalled();
    });
  });

  describe('applyProfileChanges', () => {
    const id = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';

    it('writes only the given columns in one UPDATE', async () => {
      repository.update.mockResolvedValue({ affected: 1 });

      await service.applyProfileChanges(id, { displayName: 'Ada' });

      expect(repository.update).toHaveBeenCalledTimes(1);
      expect(repository.update).toHaveBeenCalledWith({ id }, { displayName: 'Ada' });
    });

    it('a taken email (UNIQUE) is 409, not a database error', async () => {
      const driverError = Object.assign(new Error('duplicate key'), {
        code: PG_UNIQUE_VIOLATION,
        constraint: USERS_EMAIL_UNIQUE,
      });
      repository.update.mockRejectedValue(new QueryFailedError('UPDATE', [], driverError));

      await expect(service.applyProfileChanges(id, { email: 'taken@x.co' })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('other errors pass through unchanged', async () => {
      const error = new Error('connection lost');
      repository.update.mockRejectedValue(error);

      await expect(service.applyProfileChanges(id, { email: 'a@b.co' })).rejects.toBe(error);
    });
  });

  it('findForLogin selects the password hash, which is hidden by default', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(service.findForLogin('user@example.com')).resolves.toBeNull();
    expect(repository.findOne).toHaveBeenCalledWith({
      where: { email: 'user@example.com' },
      select: { id: true, status: true, passwordHash: true },
    });
  });

  it('findStatusById selects only id and status', async () => {
    const id = '0b9f6c1e-3d2a-4f5b-8c7d-1e2f3a4b5c6d';
    repository.findOne.mockResolvedValue({
      id,
      status: UserStatus.Active,
    });

    await expect(service.findStatusById(id)).resolves.toEqual({
      id,
      status: UserStatus.Active,
    });
    expect(repository.findOne).toHaveBeenCalledWith({
      where: { id },
      select: { id: true, status: true },
    });
  });

  it('findStatusByIdWithLock selects id, status and email FOR UPDATE', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(service.findStatusByIdWithLock('uuid-1')).resolves.toBeNull();
    expect(repository.findOne).toHaveBeenCalledWith({
      where: { id: 'uuid-1' },
      select: { id: true, status: true, email: true },
      lock: { mode: 'pessimistic_write' },
    });
  });
});
