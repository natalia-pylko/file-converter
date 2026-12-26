import { Module } from '@nestjs/common';

import { s3ClientProvider } from './s3-client.provider';
import { S3ClientShutdown } from './s3-client.shutdown';
import { S3_CLIENT } from './s3.constants';
import { S3Settings } from './s3.settings';

@Module({
  providers: [S3Settings, s3ClientProvider, S3ClientShutdown],
  exports: [S3Settings, S3_CLIENT],
})
export class S3Module {}
