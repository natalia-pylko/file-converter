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
