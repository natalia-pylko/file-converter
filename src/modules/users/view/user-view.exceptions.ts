import { ServiceUnavailableException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';
import { RetryAfterException } from '@/core/http/errors/retry-after.exception';

/** 429 of the per-user read limit (not the per-IP throttler); `Retry-After` is set by HttpExceptionFilter. */
export class UserReadRateLimitedException extends RetryAfterException {
  constructor(retryAfterSeconds: number) {
    super(
      codedErrorBody(
        429,
        'Too Many Requests',
        'Too many requests, try again later',
        'too_many_user_reads',
      ),
      retryAfterSeconds,
    );
  }
}

/** 503: the object of a stored photo key is missing or the storage is down; never a 404 ("no photo"). */
export class PhotoStorageException extends ServiceUnavailableException {
  constructor() {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'The photo cannot be served right now, try again later',
        'photo_unavailable',
      ),
    );
  }
}
