import { codedErrorBody } from '@/core/http/errors/error-response.dto';
import { RetryAfterException } from '@/core/http/errors/retry-after.exception';

/** 429 of the per-user change limit (PATCH and photo); `Retry-After` is set by HttpExceptionFilter. */
export class UserUpdateRateLimitedException extends RetryAfterException {
  constructor(retryAfterSeconds: number) {
    super(
      codedErrorBody(
        429,
        'Too Many Requests',
        'Too many profile changes, try again later',
        'too_many_user_updates',
      ),
      retryAfterSeconds,
    );
  }
}
