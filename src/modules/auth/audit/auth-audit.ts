import { Injectable, Logger } from '@nestjs/common';

import type { TokenRejectReason, TokenUse } from '@/modules/auth/tokens/token.types';

export type SessionRejectReason = TokenRejectReason | 'user_inactive';

/**
 * The one place that names auth log events and their fields (course 1.5).
 * Methods take ids and categories only, so a caller cannot log an email, password, token or cookie.
 * The request id is added by the logger from the request context.
 */
@Injectable()
export class AuthAudit {
  private readonly logger = new Logger('AuthAudit');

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
}
