import { Logger } from '@nestjs/common';
import sharp from 'sharp';

import type { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';

import type { PhotoStorage } from '../common/photo-storage';
import { PhotoStorageUnavailableError } from '../common/photo-storage.types';
import type { UsersSettings } from '../common/users-settings';
import { UserStatus } from '../user-status.enum';
import type { UsersService } from '../users.service';
import { CleanupJobReason } from './cleanup/cleanup-job-reason.enum';
import type { StorageCleanupJobsRepository } from './cleanup/storage-cleanup-jobs.repository';
import { UserPhotoAudit } from './user-photo.audit';
import { PhotoStorageUnavailableException } from './user-photo.exceptions';
import { UserPhotoService } from './user-photo.service';

// Unit tests have no transactional context; the real rollback and locks are proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

describe('UserPhotoService', () => {
  const users = { findProfileByIdWithLock: jest.fn(), setPhotoKey: jest.fn() };
  const storage = { write: jest.fn(), delete: jest.fn() };
  const jobs = { enqueue: jest.fn() };
  const config = { get: jest.fn((key: string) => (key === 'POSTGRES_PORT' ? 5432 : 'localhost')) };
  const audit = new UserPhotoAudit();
  const service = new UserPhotoService(
    users as unknown as UsersService,
    storage as unknown as PhotoStorage,
    jobs as unknown as StorageCleanupJobsRepository,
    { publicApiBaseUrl: 'https://api' } as UsersSettings,
    audit,
    new DatabaseOutageCheck(config as unknown as ConfigService),
  );
  const ctx = { actorUserId: 'u1', operation: 'op', kind: 'own' as const };
  const row = {
    id: 'u1',
    email: 'a@b.co',
    displayName: null,
    photoKey: null,
    status: UserStatus.Active,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  let upload: () => Promise<{ bytes: Buffer; mimetype: string }>;

  beforeAll(async () => {
    const bytes = await sharp({
      create: { width: 100, height: 100, channels: 3, background: '#000' },
    })
      .png()
      .toBuffer();
    upload = () => Promise.resolve({ bytes, mimetype: 'image/png' });
  });

  beforeEach(() => {
    jest.resetAllMocks();
    config.get.mockImplementation((key: string) => (key === 'POSTGRES_PORT' ? 5432 : 'localhost'));
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  it('a first photo queues nothing', async () => {
    users.findProfileByIdWithLock
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce({ ...row, photoKey: 'new' });

    const profile = await service.replace('u1', upload, ctx);

    expect(profile.photoUrl).toBe(`https://api/users/u1/photo?v=${row.updatedAt.getTime()}`);
    expect(jobs.enqueue).not.toHaveBeenCalled();
  });

  it('a replaced photo is queued with the target user as its owner', async () => {
    users.findProfileByIdWithLock.mockResolvedValue({ ...row, id: 'u2', photoKey: 'old' });

    await service.replace('u2', upload, ctx);

    expect(jobs.enqueue).toHaveBeenCalledWith(
      'old',
      CleanupJobReason.PhotoReplaced,
      expect.any(Date),
      'u2',
    );
  });

  it('storage down: 503 before the database is touched', async () => {
    storage.write.mockRejectedValue(new PhotoStorageUnavailableError('EIO'));
    const unavailable = jest.spyOn(audit, 'unavailable');

    await expect(service.replace('u1', upload, ctx)).rejects.toBeInstanceOf(
      PhotoStorageUnavailableException,
    );
    expect(users.findProfileByIdWithLock).not.toHaveBeenCalled();
    expect(unavailable).toHaveBeenCalledWith('storage', expect.anything());
  });

  it('database down after the write: the object stays for the orphan scan, the outage logged', async () => {
    const down = Object.assign(new Error('connect ECONNREFUSED'), {
      code: 'ECONNREFUSED',
      port: 5432,
    });
    users.findProfileByIdWithLock.mockRejectedValue(down);
    const unavailable = jest.spyOn(audit, 'unavailable');

    await expect(service.replace('u1', upload, ctx)).rejects.toBe(down);
    // The COMMIT may have gone through: deleting could leave the profile pointing at nothing.
    expect(storage.delete).not.toHaveBeenCalled();
    expect(unavailable).toHaveBeenCalledWith('database', expect.anything());
  });

  it('the cleanup of the new object fails too: the original error wins, the leftover is logged', async () => {
    const boom = new Error('boom');
    users.findProfileByIdWithLock.mockRejectedValue(boom);
    storage.delete.mockRejectedValue(new PhotoStorageUnavailableError('EIO'));
    const discardFailed = jest.spyOn(audit, 'discardFailed');

    await expect(service.replace('u1', upload, ctx)).rejects.toBe(boom);
    const [key] = storage.write.mock.calls[0] as [string];
    expect(storage.delete).toHaveBeenCalledWith(key);
    expect(discardFailed).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'EIO' }));
  });

  describe('clear', () => {
    it('a cleared photo is queued with the target user as its owner', async () => {
      users.findProfileByIdWithLock.mockResolvedValue({ ...row, id: 'u2', photoKey: 'old' });

      await service.clear('u2', ctx);

      expect(jobs.enqueue).toHaveBeenCalledWith(
        'old',
        CleanupJobReason.PhotoCleared,
        expect.any(Date),
        'u2',
      );
    });

    it('no photo: no write and no job', async () => {
      users.findProfileByIdWithLock.mockResolvedValue(row);

      await service.clear('u1', ctx);

      expect(users.setPhotoKey).not.toHaveBeenCalled();
      expect(jobs.enqueue).not.toHaveBeenCalled();
    });

    it('a not editable target is rejected before any write', async () => {
      users.findProfileByIdWithLock.mockResolvedValue({ ...row, status: UserStatus.Deleting });
      const rejected = jest.spyOn(audit, 'rejected');

      await expect(service.clear('u1', ctx)).rejects.toMatchObject({ status: 409 });
      expect(users.setPhotoKey).not.toHaveBeenCalled();
      expect(rejected).toHaveBeenCalledWith('not_editable', expect.anything());
    });
  });
});
