import { Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';
import type {
  ChallengeLogRef,
  ChallengeRef,
  ChallengeRejectReason,
  LoginFailureReason,
  LoginSubject,
  SessionRejectReason,
} from '@/modules/auth/audit/auth-audit.types';
import type { TokenUse } from '@/modules/auth/tokens/token.types';

/** The only place that writes auth log events: takes ids only, so secrets can't leak; an email becomes `emailRef`. */
@Injectable()
export class AuthAudit {
  private readonly logger = new Logger('AuthAudit');
  /** Separate key: the same email gives the same ref (attacks can be matched), no way back to it. */
  private readonly emailRefs: KeyedHmac;

  constructor(config: ConfigService) {
    this.emailRefs = new KeyedHmac(config.get('AUDIT_HMAC_KEY'));
  }

  loginSucceeded(userId: string): void {
    this.logger.log({
      message: `Login succeeded: userId=${userId}`,
      event: 'login_succeeded',
      userId,
    });
  }

  loginFailed(subject: LoginSubject, reason: LoginFailureReason): void {
    this.logger.warn({
      message: `Login failed: ${reason}`,
      event: 'login_failed',
      reason,
      ...this.subjectFields(subject),
    });
  }

  /** The 5-failures limit; the per-IP limit is logged as a 429 by HttpExceptionFilter. */
  loginRateLimited(email: string, retryAfterSeconds: number): void {
    this.logger.warn({
      message: `Login rate limited for ${retryAfterSeconds} s`,
      event: 'login_rate_limited',
      emailRef: this.emailRefs.hash(email),
      retryAfterSeconds,
    });
  }

  /** Password accepted, the letter is about to go out. */
  challengeCreated(ref: ChallengeRef): void {
    this.logger.log({
      message: `Login challenge created: userId=${ref.userId}`,
      event: 'login_challenge_created',
      ...ref,
    });
  }

  /** Same attempt, new secret: the letter is about to go out. */
  challengeResent(ref: ChallengeRef): void {
    this.logger.log({
      message: `Login challenge resent: userId=${ref.userId}`,
      event: 'login_challenge_resent',
      ...ref,
    });
  }

  /** The code or link was right: the login finishes with the token pair. */
  challengeConfirmed(ref: ChallengeRef): void {
    this.logger.log({
      message: `Login challenge confirmed: userId=${ref.userId}`,
      event: 'login_challenge_confirmed',
      ...ref,
    });
  }

  challengeRejected(reason: ChallengeRejectReason, ref: ChallengeLogRef): void {
    this.logger.warn({
      message: `Login challenge rejected: ${reason}`,
      event: 'login_challenge_rejected',
      reason,
      ...ref,
    });
  }

  /** Only the code: an SMTP error message may contain the address. */
  challengeEmailFailed(ref: ChallengeRef, errorCode?: string): void {
    this.logger.error({
      message: `Login challenge email failed: userId=${ref.userId}`,
      event: 'login_challenge_email_failed',
      ...ref,
      ...(errorCode && { errorCode }),
    });
  }

  /** No user id: logout does not need a valid token, and an unchecked one proves nothing. */
  logout(): void {
    this.logger.log({ message: 'Logout', event: 'logout' });
  }

  /** A failed refresh is `session_rejected` with `tokenUse: 'refresh'`. */
  refreshSucceeded(userId: string): void {
    this.logger.log({
      message: `Refresh succeeded: userId=${userId}`,
      event: 'refresh_succeeded',
      userId,
    });
  }

  sessionRejected(tokenUse: TokenUse, reason: SessionRejectReason, userId?: string): void {
    this.logger.warn({
      message: `Session rejected: ${tokenUse} token, ${reason}`,
      event: 'session_rejected',
      tokenUse,
      reason,
      ...(userId && { userId }),
    });
  }

  tokenSigningFailed(userId: string, errorCode?: string): void {
    this.logger.error({
      message: `Token signing failed: userId=${userId}`,
      event: 'token_signing_failed',
      userId,
      ...(errorCode && { errorCode }),
    });
  }

  private subjectFields(subject: LoginSubject): { userId: string } | { emailRef: string } {
    return 'userId' in subject
      ? { userId: subject.userId }
      : { emailRef: this.emailRefs.hash(subject.email) };
  }
}
