import {
  BadRequestException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';

import { RetryAfterException } from '@/core/http/errors/retry-after.exception';

import { RESEND_COOLDOWN_SECONDS } from './email-challenge.policy';

// Shared by registration, login and email change (3.1.5): names without the scenario.

/** 400: wrong, expired, used or unknown code/token, or the wrong method — one answer for all. */
export class InvalidConfirmationException extends BadRequestException {
  constructor() {
    super('Invalid or expired confirmation');
  }
}

/** 429: 5 wrong codes; only a new letter unlocks it. Plain string body: no `error` field. */
export class ConfirmationAttemptsExhaustedException extends HttpException {
  constructor() {
    super('Too many invalid attempts, request a new code', HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** 429: less than a minute since the last letter; the seconds go to `Retry-After`. */
export class ResendCooldownException extends RetryAfterException {
  constructor(retryAfterSeconds: number = RESEND_COOLDOWN_SECONDS) {
    super('A new letter can be sent once a minute', retryAfterSeconds);
  }
}

/** 503: SMTP failed after COMMIT; the attempt stays. */
export class ConfirmationEmailNotSentException extends ServiceUnavailableException {
  constructor() {
    super('Confirmation email could not be sent');
  }
}
