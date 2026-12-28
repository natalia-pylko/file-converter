import { HeadBucketCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';

import { errorCodeOrName } from '@/core/logging/error-code';

import { isS3Misconfiguration } from './is-s3-misconfiguration';
import { S3MisconfiguredError } from './s3-misconfigured.error';
import type { S3Settings } from './s3.settings';

export async function checkS3Bucket(
  client: S3Client,
  settings: S3Settings,
  onFailure: (error: unknown) => void,
): Promise<void> {
  try {
    await client.send(new HeadBucketCommand({ Bucket: settings.bucket }));
  } catch (error) {
    onFailure(error);
    if (settings.failStartOnMisconfiguration && isS3Misconfiguration(error)) {
      throw new S3MisconfiguredError(errorCodeOrName(error));
    }
  }
}
