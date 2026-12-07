import { HttpException, HttpStatus } from '@nestjs/common';

/** 429 with a `Retry-After` header (set by HttpExceptionFilter). */
export class RetryAfterException extends HttpException {
  constructor(
    response: string | Record<string, unknown>,
    readonly retryAfterSeconds: number,
  ) {
    super(response, HttpStatus.TOO_MANY_REQUESTS);
  }
}
