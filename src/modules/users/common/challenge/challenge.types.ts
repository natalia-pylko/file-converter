import type { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

/** A confirm body of either kind, as the challenge services read it. */
export interface ChallengeConfirmInput {
  challengeId: string;
  secret: string;
  method: ConfirmationMethod;
}
