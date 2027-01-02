import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { S3Client } from '@aws-sdk/client-s3';
import { Test } from '@nestjs/testing';

import { S3_CLIENT } from '@/core/storage/s3/s3.constants';
import { S3Settings } from '@/core/storage/s3/s3.settings';

import { LocalPhotoStorage } from './local-photo-storage';
import { PhotoStorage } from './photo-storage';
import { PHOTO_STORAGE_MARKER } from './photo-storage.constants';
import { photoStorageProvider } from './photo-storage.provider';
import { S3PhotoStorage } from './s3-photo-storage';
import { UsersSettings } from './users-settings';

describe('photoStorageProvider', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'photo-provider-'));
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  const build = async (driver: UsersSettings['photoStorageDriver']) => {
    const module = await Test.createTestingModule({
      providers: [
        photoStorageProvider,
        {
          provide: UsersSettings,
          useValue: { photoStorageDriver: driver, photoDir: root, nodeEnv: 'test' },
        },
        { provide: S3Settings, useValue: { bucket: 'b' } },
        { provide: S3_CLIENT, useValue: new S3Client({ region: 'us-east-1' }) },
      ],
    }).compile();
    await module.init();
    return module;
  };

  it('local driver gives the local storage, and Nest runs its start hook', async () => {
    const module = await build('local');

    expect(module.get(PhotoStorage)).toBeInstanceOf(LocalPhotoStorage);
    await expect(readdir(root)).resolves.toEqual([PHOTO_STORAGE_MARKER]);
    await module.close();
  });

  it('s3 driver gives the S3 storage and leaves the disk alone', async () => {
    const module = await build('s3');

    expect(module.get(PhotoStorage)).toBeInstanceOf(S3PhotoStorage);
    await expect(readdir(root)).resolves.toEqual([]);
    await module.close();
  });
});
