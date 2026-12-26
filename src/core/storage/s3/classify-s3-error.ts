import { errorCodeOrName } from '@/core/logging/error-code';

import type { S3ErrorClass } from './s3.types';

/** Never reads the message: it may contain the bucket or the key. */
export function classifyS3Error(error: unknown): S3ErrorClass {
  const { name, $metadata } = (error ?? {}) as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const status = $metadata?.httpStatusCode;

  // A missing bucket is also a 404, but it is a broken setup, not a missing object.
  if (name !== 'NoSuchBucket' && (status === 404 || name === 'NoSuchKey' || name === 'NotFound')) {
    return { kind: 'not_found' };
  }
  if (status === 412 || name === 'PreconditionFailed') return { kind: 'exists' };
  return { kind: 'failure', code: errorCodeOrName(error) };
}
