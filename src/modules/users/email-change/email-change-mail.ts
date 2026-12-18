import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS } from '@/core/email-challenge/email-challenge.policy';
import { linkToken } from '@/core/email-challenge/link-token';
import { MailMessage } from '@/core/mail/mail.service';

/** The letter to the NEW address: proves the user owns it. */
export function emailChangeConfirmationEmail(params: {
  to: string;
  method: ConfirmationMethod;
  challengeId: string;
  secret: string;
  confirmUrl: string;
}): MailMessage {
  const { to, method, challengeId, secret, confirmUrl } = params;
  const minutes = CONFIRMATION_TTL_SECONDS / 60;
  if (method === ConfirmationMethod.Otp) {
    return {
      to,
      subject: 'Confirm your new email',
      text: `Your email change code: ${secret}\n\nIt is valid for ${minutes} minutes.`,
    };
  }
  // Fragment, not query: the browser never sends it, and the page confirms by POST, not on open.
  const link = `${confirmUrl}#token=${linkToken(challengeId, secret)}`;
  return {
    to,
    subject: 'Confirm your new email',
    text: `Open the link while signed in to confirm your new email:\n${link}\n\nIt is valid for ${minutes} minutes.`,
  };
}
