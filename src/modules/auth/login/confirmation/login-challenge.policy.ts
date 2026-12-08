import type { ChallengeRejectReason } from '@/modules/auth/audit/auth-audit.types';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { confirmationExpired } from '@/modules/auth/email-challenge/email-challenge.policy';

import { LoginChallengeConsumedReason } from './login-challenge-consumed-reason.enum';
import type { LoginChallenge } from './login-challenge.entity';

/** Which answer a refusal gets: 400, 429, or the login 401. */
export type RejectKind = 'invalid' | 'exhausted' | 'inactive';

export interface Rejection {
  kind: RejectKind;
  /** For the log only: the client gets one answer per status. */
  reason: ChallengeRejectReason;
}

type AttemptState = Pick<LoginChallenge, 'consumedAt' | 'consumedReason' | 'method' | 'lastSentAt'>;

/** Confirm and resend: 5 wrong codes -> 429 (only a new login helps), any other close -> 400; null = open. */
export function consumedRejection(
  attempt: Pick<LoginChallenge, 'consumedAt' | 'consumedReason'>,
): Rejection | null {
  if (attempt.consumedReason === LoginChallengeConsumedReason.AttemptsExhausted) {
    return { kind: 'exhausted', reason: 'attempts_exhausted' };
  }
  if (attempt.consumedAt) {
    return { kind: 'invalid', reason: 'consumed' };
  }
  return null;
}

/**
 * Why the attempt itself can't be confirmed, before the user and the secret are checked; null = go on.
 * Order matters: an exhausted attempt stays 429 even with the right code, and an expired or
 * used one must not count a wrong code.
 */
export function rejectionOf(
  attempt: AttemptState,
  method: ConfirmationMethod,
  now: Date,
): Rejection | null {
  const consumed = consumedRejection(attempt);
  if (consumed) {
    return consumed;
  }
  if (attempt.method !== method) {
    return { kind: 'invalid', reason: 'method_mismatch' };
  }
  if (confirmationExpired(attempt.lastSentAt, now)) {
    return { kind: 'invalid', reason: 'expired' };
  }
  return null;
}
