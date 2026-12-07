import { Injectable } from '@nestjs/common';

import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { TokenService } from '@/modules/auth/tokens/token.service';
import type { TokenPair, TokenUse } from '@/modules/auth/tokens/token.types';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

/** One check for access (guard) and refresh: a valid token alone is not enough, the user must be active now. */
@Injectable()
export class SessionService {
  constructor(
    private readonly tokens: TokenService,
    private readonly users: UsersService,
    private readonly audit: AuthAudit,
  ) {}

  /** Returns the user id; any failure is the same 401. A DB outage propagates as 503. */
  async authenticate(token: string | undefined, use: TokenUse): Promise<string> {
    const check = await this.tokens.verify(token, use);
    if (!check.ok) {
      this.audit.sessionRejected(use, check.reason);
      throw new InvalidSessionException();
    }

    // Read on every request: a blocked or deleted user loses access at once, not after 15 minutes.
    const user = await this.users.findStatusById(check.userId);
    if (user?.status !== UserStatus.Active) {
      this.audit.sessionRejected(use, 'user_inactive', check.userId);
      throw new InvalidSessionException();
    }

    return check.userId;
  }

  /**
   * Stateless rotation (course 1.3.4): a new pair, 30 days from now. The old refresh token
   * is not stored or denylisted, so it stays valid until its own `exp`.
   */
  async refresh(refreshToken: string | undefined): Promise<TokenPair> {
    const userId = await this.authenticate(refreshToken, 'refresh');
    const pair = await this.tokens.issuePair(userId);
    this.audit.refreshSucceeded(userId);
    return pair;
  }
}
