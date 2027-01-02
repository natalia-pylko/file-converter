import { S3Client } from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';

import type { S3Settings } from './s3.settings';

/** Opens no connection until the first command. */
export function createS3Client(settings: S3Settings): S3Client {
  return new S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    credentials: settings.credentials,
    forcePathStyle: settings.forcePathStyle,
    requestHandler: new NodeHttpHandler({
      connectionTimeout: settings.requestTimeoutMs,
      requestTimeout: settings.requestTimeoutMs,
      // requestTimeout stops at the headers; this one also ends a body stream that goes silent.
      socketTimeout: settings.requestTimeoutMs,
      // Without it an exceeded requestTimeout is only logged as a warning.
      throwOnRequestTimeout: true,
    }),
    maxAttempts: 2,
    // Default checksums send streams as aws-chunked, which S3-compatible servers may reject.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}
