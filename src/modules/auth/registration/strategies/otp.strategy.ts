import { Injectable } from '@nestjs/common';

import { MailMessage } from '@/core/mail/mail.service';
import { generateOtp } from '@/modules/auth/email-challenge/challenge-secrets';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS } from '@/modules/auth/email-challenge/email-challenge.policy';

import { ConfirmationStrategy } from './confirmation.strategy';

@Injectable()
export class OtpStrategy extends ConfirmationStrategy {
  readonly method = ConfirmationMethod.Otp;

  generateSecret(): string {
    return generateOtp();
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
