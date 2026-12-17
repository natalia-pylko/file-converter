import { Injectable } from '@nestjs/common';

import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import {
  InvalidCredentialsException,
  TooManyLoginFailuresException,
} from '@/modules/auth/auth.exceptions';
import { PasswordService } from '@/modules/auth/password/password.service';
import { TokenService } from '@/modules/auth/tokens/token.service';
import type { TokenPair } from '@/modules/auth/tokens/token.types';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { LoginDto } from './dto/login.dto';
import { FailedLoginLimiter } from './failed-login-limiter';

@Injectable()
export class LoginService {
  constructor(
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly failures: FailedLoginLimiter,
    private readonly audit: AuthAudit,
  ) {}

  /** Direct login (no email step): a token pair for an active user with the right password. */
  async login({ email, password }: LoginDto, ip: string): Promise<TokenPair> {
    // Before the DB and argon2: a blocked pair costs the server nothing.
    const retryAfter = this.failures.tryBegin(email, ip);
    if (retryAfter !== null) {
      this.audit.loginRateLimited(email, retryAfter);
      throw new TooManyLoginFailuresException(retryAfter);
    }

    const { user, passwordOk } = await this.checkPassword(email, password).catch(
      (error: unknown) => {
        // DB down is not a failed password check: a 503 must not lock the user out.
        this.failures.release(email, ip);
        throw error;
      },
    );

    if (!user) {
      this.audit.loginFailed({ email }, 'unknown_email');
      throw new InvalidCredentialsException();
    }
    if (!passwordOk || user.status !== UserStatus.Active) {
      this.audit.loginFailed({ userId: user.id }, passwordOk ? 'user_inactive' : 'wrong_password');
      throw new InvalidCredentialsException();
    }

    this.failures.succeeded(email, ip);
    const pair = await this.tokens.issuePair(user.id);
    this.audit.loginSucceeded(user.id);
    return pair;
  }

  private async checkPassword(email: string, password: string) {
    const user = await this.users.findForLogin(email);
    // Always argon2, even for an unknown email: the response time does not tell it apart.
    const passwordOk = await this.passwords.verifyOrDummy(user?.passwordHash, password);
    return { user, passwordOk };
  }
}
