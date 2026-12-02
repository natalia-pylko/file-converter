import {
  BadRequestException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';

import { RetryAfterException } from '@/core/http/retry-after.exception';

import { RESEND_COOLDOWN_SECONDS } from './email-confirmations.service';

/*
 * Errors of confirming an email by a code or a link. Thrown by RegistrationService; the same
 * classes build the OpenAPI examples (errorExample), so the documented body matches the real one.
 * Names carry no "registration": email change (course 3.1.5) needs the same errors — move this
 * file to a shared folder when the second feature uses it.
 */

/** 400: wrong, expired, used or unknown code/token, or the wrong method — one answer for all. */
export class InvalidConfirmationException extends BadRequestException {
  constructor() {
    super('Invalid or expired confirmation');
  }
}

/** 429: 5 wrong codes; only resend unlocks the attempt. Plain string body: no `error` field. */
export class ConfirmationAttemptsExhaustedException extends HttpException {
  constructor() {
    super('Too many invalid attempts, request a new code', HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** 400 on resend: unknown or already active email — one answer for both. */
export class NoPendingConfirmationException extends BadRequestException {
  constructor() {
    super('No pending confirmation for this email');
  }
}

/** 429 on resend: less than a minute since the last letter; the seconds go to `Retry-After`. */
export class ResendCooldownException extends RetryAfterException {
  constructor(retryAfterSeconds: number = RESEND_COOLDOWN_SECONDS) {
    super('A new letter can be sent once a minute', retryAfterSeconds);
  }
}

/** 503: SMTP failed after COMMIT; the rows stay, resend works at once. */
export class ConfirmationEmailNotSentException extends ServiceUnavailableException {
  constructor() {
    super('Confirmation email could not be sent');
  }
}
