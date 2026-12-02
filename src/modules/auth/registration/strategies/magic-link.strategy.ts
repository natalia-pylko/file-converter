import { randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { MailMessage } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/modules/auth/registration/confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS } from '@/modules/auth/registration/email-confirmations.service';
import { RegistrationSettings } from '@/modules/auth/registration/registration-settings';

import { ConfirmationStrategy } from './confirmation.strategy';

const TOKEN_BYTES = 32;

@Injectable()
export class MagicLinkStrategy extends ConfirmationStrategy {
  readonly method = ConfirmationMethod.MagicLink;

  constructor(private readonly settings: RegistrationSettings) {
    super();
  }

  /** 32 random bytes → 43 URL-safe chars. */
  generateSecret(): string {
    return randomBytes(TOKEN_BYTES).toString('base64url');
  }

  /**
   * The token goes in the fragment (#), not the query (?): browsers never send the fragment
   * to a server, so it stays out of access logs and Referer. The frontend page POSTs it to confirm.
   */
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
