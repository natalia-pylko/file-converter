import { BadRequestException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';
import { RetryAfterException } from '@/core/http/errors/retry-after.exception';

import type { CursorProblem } from './history.types';

/** 400 with one body for every cause; `problem` is for the log. */
export class InvalidHistoryCursorException extends BadRequestException {
  constructor(readonly problem: CursorProblem) {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'The cursor is invalid, start from the first page',
        'invalid_cursor',
      ),
    );
  }
}

/** 429 of the per-user history limit (not the per-IP throttler). */
export class HistoryRateLimitedException extends RetryAfterException {
  constructor(retryAfterSeconds: number) {
    super(
      codedErrorBody(
        429,
        'Too Many Requests',
        'Too many requests, try again later',
        'too_many_history_requests',
      ),
      retryAfterSeconds,
    );
  }
}
