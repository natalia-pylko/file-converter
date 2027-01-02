import type { Logger } from '@nestjs/common';

import { PhotoStorageUnavailableError } from './photo-storage.types';

/** The one log line of a failed storage operation: no key, path or bucket. */
export function photoStorageFailure(
  logger: Logger,
  operation: string,
  errorCode: string,
): PhotoStorageUnavailableError {
  logger.warn({ message: 'Photo storage operation failed', operation, errorCode });
  return new PhotoStorageUnavailableError(errorCode);
}
