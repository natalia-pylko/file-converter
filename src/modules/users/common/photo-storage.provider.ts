import type { S3Client } from '@aws-sdk/client-s3';
import type { FactoryProvider } from '@nestjs/common';

import { S3_CLIENT } from '@/core/storage/s3/s3.constants';
import { S3Settings } from '@/core/storage/s3/s3.settings';

import { LocalPhotoStorage } from './local-photo-storage';
import { PhotoStorage } from './photo-storage';
import { S3PhotoStorage } from './s3-photo-storage';
import { UsersSettings } from './users-settings';

export const photoStorageProvider: FactoryProvider<PhotoStorage> = {
  provide: PhotoStorage,
  inject: [UsersSettings, S3Settings, S3_CLIENT],
  useFactory: (settings: UsersSettings, s3Settings: S3Settings, client: S3Client) => {
    switch (settings.photoStorageDriver) {
      case 'local':
        return new LocalPhotoStorage(settings);
      case 's3':
        return new S3PhotoStorage(client, s3Settings);
    }
  },
};
