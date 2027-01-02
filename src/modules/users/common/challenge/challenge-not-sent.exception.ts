import { ServiceUnavailableException } from '@nestjs/common';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { codedErrorBody } from '@/core/http/errors/error-response.dto';

/** 503 after COMMIT: the challenge stays, the body says how to go on, never the secret. */
export class ChallengeNotSentException extends ServiceUnavailableException {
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
