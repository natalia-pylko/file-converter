import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';
import { RetryAfterException } from '@/core/http/errors/retry-after.exception';

/** 404: no file to give; one body for every cause, so it does not tell whose the row is. */
export class StoredFileNotFoundException extends NotFoundException {
  constructor() {
    super(codedErrorBody(404, 'Not Found', 'File not found', 'stored_file_not_found'));
  }
}

/** 409: the result is not written to the storage yet. */
export class FileNotReadyException extends ConflictException {
  constructor() {
    super(codedErrorBody(409, 'Conflict', 'File is not ready yet', 'file_not_ready'));
  }
}

/** 503: the file should be there, but cannot be read. */
export class StoredFileUnavailableException extends ServiceUnavailableException {
  constructor() {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'File is temporarily unavailable',
        'stored_file_unavailable',
      ),
    );
  }
}

/** 429 of the per-user download limit (not the per-IP throttler). */
export class DownloadRateLimitedException extends RetryAfterException {
  constructor(retryAfterSeconds: number) {
    super(
      codedErrorBody(
        429,
        'Too Many Requests',
        'Too many requests, try again later',
        'too_many_downloads',
      ),
      retryAfterSeconds,
    );
  }
}
