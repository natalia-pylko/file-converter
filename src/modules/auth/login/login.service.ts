import { Injectable } from '@nestjs/common';

import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import {
  InvalidCredentialsException,
  TooManyLoginFailuresException,
} from '@/modules/auth/auth.exceptions';
import { ConfirmationRequiredResponseDto } from '@/core/email-challenge/confirmation-required-response.dto';
import { PasswordService } from '@/modules/auth/password/password.service';
import { TokenService } from '@/modules/auth/tokens/token.service';
import type { TokenPair } from '@/modules/auth/tokens/token.types';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { LoginConfirmationService } from './confirmation/login-confirmation.service';
import { LoginConfirmationSettings } from './confirmation/login-confirmation-settings';
import { LoginDto } from './dto/login.dto';
import { FailedLoginLimiter } from './failed-login-limiter';

/** Direct login gives the pair; with email confirmation on, a 202 body and a letter instead. */
export type LoginResult =
  | { kind: 'tokens'; pair: TokenPair }
  | { kind: 'confirmation'; response: ConfirmationRequiredResponseDto };

@Injectable()
export class LoginService {
  constructor(
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly failures: FailedLoginLimiter,
    private readonly audit: AuthAudit,
    private readonly confirmationSettings: LoginConfirmationSettings,
    private readonly confirmation: LoginConfirmationService,
  ) {}

  async login({ email, password }: LoginDto, ip: string): Promise<LoginResult> {
    // Before the DB and argon2: a blocked pair costs the server nothing.
    const slot = await this.failures.reserveAttempt(email, ip);
    if ('blockedForSeconds' in slot) {
      this.audit.loginRateLimited(email, slot.blockedForSeconds);
      throw new TooManyLoginFailuresException(slot.blockedForSeconds);
    }

    const { user, passwordOk } = await this.checkPassword(email, password).catch(
      async (error: unknown) => {
        // DB down is not a failed password check: a 503 must not lock the user out.
        // A failed release is already logged by failClosed; the original error matters more.
        await this.failures.releaseAttempt(email, ip, slot.attemptId).catch(() => undefined);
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

    // The password was right: an email step that follows is not a failed login.
    await this.failures.clearFailures(email, ip).catch(async (error: unknown) => {
      // Do not leave a right password counted as a failure.
      await this.failures.releaseAttempt(email, ip, slot.attemptId).catch(() => undefined);
      throw error;
    });
    if (this.confirmationSettings.enabled) {
      return { kind: 'confirmation', response: await this.confirmation.start(user.id, email) };
    }
    const pair = await this.tokens.issuePair(user.id);
    this.audit.loginSucceeded(user.id);
    return { kind: 'tokens', pair };
  }

  private async checkPassword(email: string, password: string) {
    const user = await this.users.findForLogin(email);
    // Always argon2, even for an unknown email: the response time does not tell it apart.
    const passwordOk = await this.passwords.verifyOrDummy(user?.passwordHash, password);
    return { user, passwordOk };
  }
}
