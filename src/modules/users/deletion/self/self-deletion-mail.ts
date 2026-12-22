import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS } from '@/core/email-challenge/email-challenge.policy';
import { linkToken } from '@/core/email-challenge/link-token';
import { MailMessage } from '@/core/mail/mail.service';

/** The letter to the CURRENT address: the session alone is not enough to delete the account. */
export function selfDeletionConfirmationEmail(params: {
  to: string;
  method: ConfirmationMethod;
  challengeId: string;
  secret: string;
  confirmUrl: string;
}): MailMessage {
  const { to, method, challengeId, secret, confirmUrl } = params;
  const minutes = CONFIRMATION_TTL_SECONDS / 60;
  // Fragment, not query: the browser never sends it, and the page confirms by POST, not on open.
  const step =
    method === ConfirmationMethod.Otp
      ? `Your account deletion code: ${secret}`
      : `Open the link while signed in to delete your account:\n${confirmUrl}#token=${linkToken(challengeId, secret)}`;
  return {
    to,
    subject: 'Confirm deleting your account',
    text:
      `${step}\n\nIt is valid for ${minutes} minutes.\n\n` +
      'Deletion cannot be undone: your profile, files and access will be gone.\n' +
      'If you did not ask for this, ignore this letter and do not share it.',
  };
}
