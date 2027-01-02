import type { Logger } from '@nestjs/common';

import { ResultStorageUnavailableError } from './result-storage-unavailable.error';

/** The one log line of a failed storage operation: no key, path or bucket. */
export function resultStorageFailure(
  logger: Logger,
  operation: string,
  errorCode: string,
): ResultStorageUnavailableError {
  logger.warn({
    message: 'Result storage operation failed',
    event: 'transformation_storage_failed',
    operation,
    errorCode,
  });
  return new ResultStorageUnavailableError(errorCode);
}
