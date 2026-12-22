import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { confirmationExpired } from '@/core/email-challenge/email-challenge.policy';

import type { DeletionChallenge } from './deletion-challenge.entity';
import type { DeletionChallengeRejection } from './deletion-challenge.types';
import { DeletionConsumedReason } from './deletion-consumed-reason.enum';

type Consumed = Pick<DeletionChallenge, 'consumedReason'>;
type ChallengeState = Consumed & Pick<DeletionChallenge, 'method' | 'lastSentAt'>;

/** A closed challenge never opens again. Exhausted → a new start helps; job_exists → already deleting. */
export function consumedRejection(challenge: Consumed): DeletionChallengeRejection | null {
  switch (challenge.consumedReason) {
    case null:
      return null;
    case DeletionConsumedReason.AttemptsExhausted:
      return { kind: 'exhausted', reason: 'attempts_exhausted' };
    case DeletionConsumedReason.JobExists:
      return { kind: 'job_exists', reason: 'job_exists' };
    default:
      return { kind: 'invalid', reason: 'consumed' };
  }
}

/**
 * Why the challenge can't be confirmed, before the user and the secret are checked; null = go on.
 * Order matters: a closed one keeps its own answer, and an expired one must not count a wrong code.
 */
export function rejectionOf(
  challenge: ChallengeState,
  method: ConfirmationMethod,
  now: Date,
): DeletionChallengeRejection | null {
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
