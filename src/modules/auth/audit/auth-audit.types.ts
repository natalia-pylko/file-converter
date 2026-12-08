import type { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import type { TokenRejectReason } from '@/modules/auth/tokens/token.types';

export type SessionRejectReason = TokenRejectReason | 'user_inactive';
export type LoginFailureReason = 'unknown_email' | 'wrong_password' | 'user_inactive';

/** Why a login challenge step was refused; the client gets one generic answer per status. */
export type ChallengeRejectReason = 'cooldown';

/** The attempt a challenge event is about (course 1.5: userId, method, attemptId). */
export interface ChallengeRef {
  userId: string;
  attemptId: string;
  method: ConfirmationMethod;
}

/** A known user is logged by id; an unknown email only as `emailRef`. */
export type LoginSubject = { userId: string } | { email: string };
