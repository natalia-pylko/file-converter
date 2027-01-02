import { PassThrough } from 'node:stream';

import { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { UserNotFoundException } from '../users.exceptions';
import { UsersService } from '../users.service';
import { PhotoStorage } from '../common/photo-storage';
import { UsersSettings } from '../common/users-settings';
import { UserStatus } from '../user-status.enum';
import { PhotoStorageException } from './user-view.exceptions';
import { UserViewService } from './user-view.service';
import { ReadContext } from './user-view.types';
import { UsersAudit } from './users-audit';

describe('UserViewService', () => {
  const users = { findProfileById: jest.fn(), findPhotoRefById: jest.fn() };
  const storage = { read: jest.fn() };
  const audit = {
    foreignRead: jest.fn(),
    notFound: jest.fn(),
    unavailable: jest.fn(),
    photoInconsistent: jest.fn(),
  };
  const service = new UserViewService(
    users as unknown as UsersService,
    storage as unknown as PhotoStorage,
    { publicApiBaseUrl: 'https://api.example.com' } as unknown as UsersSettings,
    audit as unknown as UsersAudit,
    new DatabaseOutageCheck({
      get: (key: string) => (key === 'POSTGRES_HOST' ? 'localhost' : 5432),
    } as ConfigService),
  );

  const own: ReadContext = { actorUserId: 'u1', operation: 'Op.run', kind: 'own' };
  const foreign: ReadContext = { actorUserId: 'u1', operation: 'Op.run', kind: 'foreign' };
  const row = {
    id: 'u2',
    email: 'user@example.com',
    displayName: null,
    photoKey: 'k1.webp',
    status: UserStatus.Active,
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    updatedAt: new Date('2026-12-01T10:00:00.000Z'),
  };

  beforeEach(() => jest.clearAllMocks());

  describe('getProfile', () => {
    it('returns the safe profile; a foreign read is logged, an own one is not', async () => {
      users.findProfileById.mockResolvedValue(row);

      const profile = await service.getProfile('u2', foreign);
      await service.getProfile('u2', own);

      expect(Object.keys(profile).sort()).toEqual([
        'createdAt',
        'displayName',
        'email',
        'id',
        'photoUrl',
        'status',
        'updatedAt',
      ]);
      expect(profile.photoUrl).toMatch(/^https:\/\/api\.example\.com\/users\/u2\/photo\?v=\d+$/);
      expect(audit.foreignRead).toHaveBeenCalledTimes(1);
      expect(audit.foreignRead).toHaveBeenCalledWith(
        expect.objectContaining({ actorUserId: 'u1', targetUserId: 'u2', kind: 'foreign' }),
      );
    });

    it('404 for a missing user, logged with the target (the actor was already let in)', async () => {
      users.findProfileById.mockResolvedValue(null);

      await expect(service.getProfile('u2', foreign)).rejects.toBeInstanceOf(UserNotFoundException);
      expect(audit.notFound).toHaveBeenCalledWith(
        expect.objectContaining({ targetUserId: 'u2', kind: 'foreign' }),
      );
      expect(audit.foreignRead).not.toHaveBeenCalled();
    });

    it('a lost database is logged as such and the error goes on unchanged', async () => {
      const outage = Object.assign(new Error('connect ECONNREFUSED'), {
        code: 'ECONNREFUSED',
        port: 5432,
      });
      users.findProfileById.mockRejectedValue(outage);

      await expect(service.getProfile('u2', own)).rejects.toBe(outage);
      expect(audit.unavailable).toHaveBeenCalledWith('database', expect.any(Object));
    });

    it('an ordinary bug is not reported as a database outage', async () => {
      users.findProfileById.mockRejectedValue(new TypeError('bug'));

      await expect(service.getProfile('u2', own)).rejects.toBeInstanceOf(TypeError);
      expect(audit.unavailable).not.toHaveBeenCalled();
    });
  });

  describe('openPhoto', () => {
    const ref = (overrides: object = {}) => ({
      id: 'u2',
      status: UserStatus.Active,
      photoKey: 'k1.webp',
      ...overrides,
    });

    it('returns the stream of the stored key', async () => {
      const stream = new PassThrough();
      users.findPhotoRefById.mockResolvedValue(ref());
      storage.read.mockResolvedValue({ status: 'found', stream });

      await expect(service.openPhoto('u2', foreign)).resolves.toBe(stream);
      expect(storage.read).toHaveBeenCalledWith('k1.webp');
      expect(audit.foreignRead).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['no such user', null],
      ['no photo', ref({ photoKey: null })],
      ['deleting', ref({ status: UserStatus.Deleting })],
      ['deleted', ref({ status: UserStatus.Deleted })],
    ])('404 without touching the storage: %s', async (_label, found) => {
      users.findPhotoRefById.mockResolvedValue(found);

      await expect(service.openPhoto('u2', own)).rejects.toBeInstanceOf(UserNotFoundException);
      expect(storage.read).not.toHaveBeenCalled();
      expect(audit.notFound).toHaveBeenCalledTimes(1);
    });

    it('a key whose object is missing is 503 and a consistency alarm, not 404', async () => {
      users.findPhotoRefById.mockResolvedValue(ref());
      storage.read.mockResolvedValue({ status: 'not_found' });

      await expect(service.openPhoto('u2', own)).rejects.toBeInstanceOf(PhotoStorageException);
      expect(audit.photoInconsistent).toHaveBeenCalledTimes(1);
    });

    it('an unavailable storage is 503 and logged as the storage', async () => {
      users.findPhotoRefById.mockResolvedValue(ref());
      storage.read.mockResolvedValue({ status: 'unavailable' });

      await expect(service.openPhoto('u2', own)).rejects.toBeInstanceOf(PhotoStorageException);
      expect(audit.unavailable).toHaveBeenCalledWith('storage', expect.any(Object));
      expect(audit.photoInconsistent).not.toHaveBeenCalled();
    });

    it('a stream that fails after it was handed out is logged for the monitoring', async () => {
      const stream = new PassThrough();
      users.findPhotoRefById.mockResolvedValue(ref());
      storage.read.mockResolvedValue({ status: 'found', stream });

      await service.openPhoto('u2', own);
      stream.emit('error', new Error('disk gone'));

      expect(audit.unavailable).toHaveBeenCalledWith('storage', expect.any(Object));
    });
  });
});
