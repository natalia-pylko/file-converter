import { HttpException, HttpStatus, ServiceUnavailableException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';

/** 503 after COMMIT: the attempt stays, so the body says how to continue (course 1.3.1), never the secret. */
export class LoginConfirmationEmailNotSentException extends ServiceUnavailableException {
  constructor(attempt: { id: string; method: ConfirmationMethod }, retryAfterSeconds: number) {
    super({
      ...codedErrorBody(
        503,
        'Service Unavailable',
        'Confirmation email could not be sent, try again later',
        'confirmation_email_not_sent',
      ),
      confirmationRequired: true,
      method: attempt.method,
      attemptId: attempt.id,
      retryAfterSeconds,
    });
  }
}

/** 429: 5 wrong codes. Unlike registration, resend does not unlock it: only a new login does. */
export class LoginAttemptsExhaustedException extends HttpException {
  constructor() {
    super('Too many invalid attempts, start a new login', HttpStatus.TOO_MANY_REQUESTS);
  }
}
