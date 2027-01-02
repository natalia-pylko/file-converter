import { MailMessage } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS } from '@/core/email-challenge/email-challenge.policy';
import { linkToken } from '@/core/email-challenge/link-token';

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
  const link = `${confirmUrl}#token=${linkToken(attemptId, secret)}`;
  return {
    to,
    subject: 'Confirm your sign-in',
    text: `Open the link to finish signing in:\n${link}\n\nIt is valid for ${minutes} minutes.`,
  };
}
