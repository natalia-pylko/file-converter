import { S3Client } from '@aws-sdk/client-s3';

import type { S3Settings } from '@/core/storage/s3/s3.settings';

import { LocalResultStorage } from './local-result-storage';
import { resultStorageProvider } from './result-storage.provider';
import type { ResultStorageSettings } from './result-storage.settings';
import { S3ResultStorage } from './s3-result-storage';

describe('resultStorageProvider', () => {
  const build = (driver: ResultStorageSettings['driver']): unknown =>
    resultStorageProvider.useFactory(
      { driver, dir: 'storage' } as ResultStorageSettings,
      { bucket: 'b' } as S3Settings,
      new S3Client({ region: 'us-east-1' }),
    );

  it('local driver gives the local storage', () => {
    expect(build('local')).toBeInstanceOf(LocalResultStorage);
  });

  it('s3 driver gives the S3 storage', () => {
    expect(build('s3')).toBeInstanceOf(S3ResultStorage);
  });
});
