import { Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';
import type { TokenRejectReason, TokenUse } from '@/modules/auth/tokens/token.types';

export type SessionRejectReason = TokenRejectReason | 'user_inactive';
export type LoginFailureReason = 'unknown_email' | 'wrong_password' | 'user_inactive';

/** A known user is logged by id; an unknown email only as `emailRef`. */
export type LoginSubject = { userId: string } | { email: string };

/**
 * The one place that names auth log events and their fields (course 1.5).
 * Methods take ids and categories only, so a caller cannot log a password, token or cookie;
 * an email is turned into `emailRef` here and never logged as is.
 * The request id is added by the logger from the request context.
 */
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
