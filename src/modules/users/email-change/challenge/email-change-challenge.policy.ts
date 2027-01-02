import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { confirmationExpired } from '@/core/email-challenge/email-challenge.policy';

import type { EmailChangeRejection } from '../email-change.types';
import { EmailChangeConsumedReason } from './email-change-consumed-reason.enum';
import type { EmailChangeChallenge } from './email-change-challenge.entity';

type Consumed = Pick<EmailChangeChallenge, 'consumedAt' | 'consumedReason'>;
type ChallengeState = Consumed & Pick<EmailChangeChallenge, 'method' | 'lastSentAt'>;

/**
 * Resend and confirm: a closed challenge never opens again. Exhausted → 429 (a new start helps),
 * closed by an admin or a taken address → 409 (the email question is settled), any other → 400.
 */
export function consumedRejection(challenge: Consumed): EmailChangeRejection | null {
  switch (challenge.consumedReason) {
    case null:
      return null;
    case EmailChangeConsumedReason.AttemptsExhausted:
      return { kind: 'exhausted', reason: 'attempts_exhausted' };
    case EmailChangeConsumedReason.AdminOverride:
      return { kind: 'conflict', reason: 'admin_override' };
    case EmailChangeConsumedReason.EmailConflict:
      return { kind: 'conflict', reason: 'email_conflict' };
    default:
      return { kind: 'invalid', reason: 'consumed' };
  }
}

/**
 * Why the challenge itself can't be confirmed, before the user and the secret are checked; null = go on.
 * Order matters: a closed one keeps its own answer even with the right code, and an expired one
 * must not count a wrong code.
 */
export function rejectionOf(
  challenge: ChallengeState,
  method: ConfirmationMethod,
  now: Date,
): EmailChangeRejection | null {
  const consumed = consumedRejection(challenge);
  if (consumed) {
    return consumed;
  }
  if (challenge.method !== method) {
    return { kind: 'invalid', reason: 'method_mismatch' };
  }
  if (confirmationExpired(challenge.lastSentAt, now)) {
    return { kind: 'invalid', reason: 'expired' };
  }
  return null;
}
