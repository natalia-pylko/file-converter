import { ConflictException, ServiceUnavailableException } from '@nestjs/common';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { codedErrorBody } from '@/core/http/errors/error-response.dto';
import { RetryAfterException } from '@/core/http/errors/retry-after.exception';

/** 409: the challenge was closed by an admin's direct change or by a taken address. */
export class EmailChangeClosedException extends ConflictException {
  constructor() {
    super(
      codedErrorBody(
        409,
        'Conflict',
        'This email change is no longer possible',
        'email_change_closed',
      ),
    );
  }
}

/** 409: the new address equals the current one after normalization. */
export class SameEmailException extends ConflictException {
  constructor() {
    super(codedErrorBody(409, 'Conflict', 'This is already your email', 'email_unchanged'));
  }
}

/** 429: 5 letters per user per hour (course 1.6); `Retry-After` is set by HttpExceptionFilter. */
export class EmailChangeMailLimitException extends RetryAfterException {
  constructor(retryAfterSeconds: number) {
    super(
      codedErrorBody(
        429,
        'Too Many Requests',
        'Too many email change letters, try again later',
        'too_many_email_change_letters',
      ),
      retryAfterSeconds,
    );
  }
}

/** 503 after COMMIT: the challenge stays, the body says how to go on (course 1.3.2), never the secret. */
export class EmailChangeNotSentException extends ServiceUnavailableException {
  constructor(challenge: { id: string; method: ConfirmationMethod }, retryAfterSeconds: number) {
    super({
      ...codedErrorBody(
        503,
        'Service Unavailable',
        'Confirmation email could not be sent, try again later',
        'confirmation_email_not_sent',
      ),
      confirmationRequired: true,
      method: challenge.method,
      challengeId: challenge.id,
      retryAfterSeconds,
    });
  }
}
