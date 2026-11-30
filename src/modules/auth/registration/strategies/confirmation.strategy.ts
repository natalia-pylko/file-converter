import { MailMessage } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/modules/auth/registration/confirmation-method.enum';

/**
 * What differs between OTP and magic link: the secret's shape and the letter.
 * Everything else (TTL, attempts, cooldown, sending, 503) is shared and lives in RegistrationService.
 */
export abstract class ConfirmationStrategy {
  abstract readonly method: ConfirmationMethod;

  /** A fresh random secret. Goes only into the letter; the DB stores its HMAC. */
  abstract generateSecret(): string;

  abstract buildEmail(to: string, secret: string): MailMessage;
}
