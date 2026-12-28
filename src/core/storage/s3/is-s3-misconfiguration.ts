import { errorCodeOf } from '@/core/logging/error-code';

/** A retry cannot help: the server refused, or its host name does not exist. Other failures may pass. */
export function isS3Misconfiguration(error: unknown): boolean {
  if (errorCodeOf(error) === 'ENOTFOUND') return true;
  const { $metadata } = (error ?? {}) as { $metadata?: { httpStatusCode?: number } };
  const status = $metadata?.httpStatusCode;

  return status !== undefined && status >= 300 && status < 500 && status !== 408 && status !== 429;
}
