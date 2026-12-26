import type { FactoryProvider } from '@nestjs/common';
import type { S3Client } from '@aws-sdk/client-s3';

import { createS3Client } from './create-s3-client';
import { S3_CLIENT } from './s3.constants';
import { S3Settings } from './s3.settings';

export const s3ClientProvider: FactoryProvider<S3Client> = {
  provide: S3_CLIENT,
  inject: [S3Settings],
  useFactory: createS3Client,
};
