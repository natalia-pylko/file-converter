import { MailMessage } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';

/** Only what differs between OTP and magic link; the rest is shared in RegistrationService. */
export abstract class ConfirmationStrategy {
  abstract readonly method: ConfirmationMethod;

  /** A fresh random secret. Goes only into the letter; the DB stores its HMAC. */
  abstract generateSecret(): string;

  abstract buildEmail(to: string, secret: string): MailMessage;
}
