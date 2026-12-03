import { randomInt } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { MailMessage } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/modules/auth/registration/confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS } from '@/modules/auth/registration/email-confirmations.service';

import { ConfirmationStrategy } from './confirmation.strategy';

const OTP_LENGTH = 6;

@Injectable()
export class OtpStrategy extends ConfirmationStrategy {
  readonly method = ConfirmationMethod.Otp;

  /** Cryptographic randomness (not Math.random); leading zeros kept: "004217". */
  generateSecret(): string {
    return randomInt(0, 10 ** OTP_LENGTH)
      .toString()
      .padStart(OTP_LENGTH, '0');
  }

  buildEmail(to: string, code: string): MailMessage {
    const minutes = CONFIRMATION_TTL_SECONDS / 60;
    return {
      to,
      subject: 'Your confirmation code',
      text: `Your confirmation code: ${code}\n\nIt is valid for ${minutes} minutes.`,
    };
  }
}
