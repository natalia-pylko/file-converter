import { BadRequestException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';
import { RetryAfterException } from '@/core/http/errors/retry-after.exception';

import type { CursorProblem } from './cursor/user-list-cursor.types';

/** 400 with one body for every cause: details would help to forge a cursor. `problem` is for the log. */
export class InvalidCursorException extends BadRequestException {
  constructor(readonly problem: CursorProblem) {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'The cursor is invalid or expired, start from the first page',
        'invalid_cursor',
      ),
    );
  }
}

/** 429 of the per-user list limit (not the per-IP throttler); `Retry-After` is set by HttpExceptionFilter. */
export class UserListRateLimitedException extends RetryAfterException {
  constructor(retryAfterSeconds: number) {
    super(
      codedErrorBody(
        429,
        'Too Many Requests',
        'Too many requests, try again later',
        'too_many_user_lists',
      ),
      retryAfterSeconds,
    );
  }
}
