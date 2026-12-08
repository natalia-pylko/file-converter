import { MailMessage } from '@/core/mail/mail.service';
import { generateLinkSecret, generateOtp } from '@/modules/auth/email-challenge/challenge-secrets';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS } from '@/modules/auth/email-challenge/email-challenge.policy';

export const generateLoginSecret = (method: ConfirmationMethod): string =>
  method === ConfirmationMethod.Otp ? generateOtp() : generateLinkSecret();

/** The link carries the attempt id too: the attempt is found by id, then the HMAC is compared. */
export const loginLinkToken = (attemptId: string, secret: string): string =>
  `${attemptId}.${secret}`;

/** The DTO has already checked the format, so the split always gives two parts. */
export function parseLoginLinkToken(token: string): { attemptId: string; secret: string } {
  const [attemptId, secret] = token.split('.');
  return { attemptId, secret };
}

export function loginConfirmationEmail(params: {
  to: string;
  method: ConfirmationMethod;
  attemptId: string;
  secret: string;
  confirmUrl: string;
}): MailMessage {
  const { to, method, attemptId, secret, confirmUrl } = params;
  const minutes = CONFIRMATION_TTL_SECONDS / 60;
  if (method === ConfirmationMethod.Otp) {
    return {
      to,
      subject: 'Your sign-in code',
      text: `Your sign-in code: ${secret}\n\nIt is valid for ${minutes} minutes.`,
    };
  }
  // Token in the fragment (#), not the query: browsers never send it, so it stays out of logs.
  const link = `${confirmUrl}#token=${loginLinkToken(attemptId, secret)}`;
  return {
    to,
    subject: 'Confirm your sign-in',
    text: `Open the link to finish signing in:\n${link}\n\nIt is valid for ${minutes} minutes.`,
  };
}
