import { Injectable } from '@nestjs/common';

import { MailMessage } from '@/core/mail/mail.service';
import { generateLinkSecret } from '@/modules/auth/email-challenge/challenge-secrets';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS } from '@/modules/auth/email-challenge/email-challenge.policy';
import { RegistrationSettings } from '@/modules/auth/registration/registration-settings';

import { ConfirmationStrategy } from './confirmation.strategy';

@Injectable()
export class MagicLinkStrategy extends ConfirmationStrategy {
  readonly method = ConfirmationMethod.MagicLink;

  constructor(private readonly settings: RegistrationSettings) {
    super();
  }

  generateSecret(): string {
    return generateLinkSecret();
  }

  /** Token in the fragment (#), not the query: browsers never send it, so it stays out of logs. */
  buildEmail(to: string, token: string): MailMessage {
    const link = `${this.settings.confirmUrl}#token=${token}`;
    const minutes = CONFIRMATION_TTL_SECONDS / 60;
    return {
      to,
      subject: 'Confirm your email',
      text: `Open the link to confirm your email:\n${link}\n\nIt is valid for ${minutes} minutes.`,
    };
  }
}
