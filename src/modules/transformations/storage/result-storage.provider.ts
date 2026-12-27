import type { S3Client } from '@aws-sdk/client-s3';
import type { FactoryProvider } from '@nestjs/common';

import { S3_CLIENT } from '@/core/storage/s3/s3.constants';
import { S3Settings } from '@/core/storage/s3/s3.settings';

import { LocalResultStorage } from './local-result-storage';
import { ResultStorage } from './result-storage';
import { ResultStorageSettings } from './result-storage.settings';
import { S3ResultStorage } from './s3-result-storage';

export const resultStorageProvider: FactoryProvider<ResultStorage> = {
  provide: ResultStorage,
  inject: [ResultStorageSettings, S3Settings, S3_CLIENT],
  useFactory: (settings: ResultStorageSettings, s3Settings: S3Settings, client: S3Client) => {
    switch (settings.driver) {
      case 'local':
        return new LocalResultStorage(settings);
      case 's3':
        return new S3ResultStorage(client, s3Settings);
    }
  },
};
