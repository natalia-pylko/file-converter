import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { errorCodeOf } from '@/core/logging/error-code';
import { MailService } from '@/core/mail/mail.service';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import type { ChallengeRef } from '@/modules/auth/audit/auth-audit.types';
import { InvalidCredentialsException } from '@/modules/auth/auth.exceptions';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { ConfirmationRequiredResponseDto } from '@/modules/auth/email-challenge/confirmation-required-response.dto';
import { ResendCooldownException } from '@/modules/auth/email-challenge/email-challenge.exceptions';
import { secondsUntilResend } from '@/modules/auth/email-challenge/email-challenge.policy';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { LoginChallengeConsumedReason } from './login-challenge-consumed-reason.enum';
import { LoginChallenge } from './login-challenge.entity';
import { LoginChallengesRepository } from './login-challenges.repository';
import { generateLoginSecret, loginConfirmationEmail } from './login-confirmation-mail';
import { LoginConfirmationSecretService } from './login-confirmation-secret.service';
import { LoginConfirmationSettings } from './login-confirmation-settings';
import { LoginConfirmationEmailNotSentException } from './login-confirmation.exceptions';

const refOf = (challenge: LoginChallenge): ChallengeRef => ({
  userId: challenge.userId,
  attemptId: challenge.id,
  method: challenge.method,
});

/** The email step of login (course 1.3.1 steps 6–8, 1.3.2). */
@Injectable()
export class LoginConfirmationService {
  constructor(
    private readonly challenges: LoginChallengesRepository,
    private readonly users: UsersService,
    private readonly secrets: LoginConfirmationSecretService,
    private readonly mail: MailService,
    private readonly settings: LoginConfirmationSettings,
    private readonly audit: AuthAudit,
  ) {}

  /** After the right password: a new attempt and a letter instead of the cookies. */
  async start(userId: string, email: string): Promise<ConfirmationRequiredResponseDto> {
    // Cheap check without locks: most repeats stop here, before a transaction.
    const open = await this.challenges.findOpenByUserId(userId);
    this.throwIfCoolingDown(open);

    const method = this.settings.method;
    const secret = generateLoginSecret(method);
    const challenge = await this.replaceOpenAttempt(userId, method, this.secrets.hash(secret));
    this.audit.challengeCreated(refOf(challenge));

    // After COMMIT: a rollback cannot recall a letter that already went out.
    await this.sendLetter(email, challenge, secret);
    return ConfirmationRequiredResponseDto.of(challenge);
  }

  /** Lock order user → attempt everywhere, so two requests never wait for each other in a cycle. */
  @Transactional()
  private async replaceOpenAttempt(
    userId: string,
    method: ConfirmationMethod,
    secretHash: string,
  ): Promise<LoginChallenge> {
    const user = await this.users.findStatusByIdWithLock(userId);
    if (user?.status !== UserStatus.Active) {
      // Blocked between the password check and here: same 401 as login, nothing written.
      this.audit.loginFailed({ userId }, 'user_inactive');
      throw new InvalidCredentialsException();
    }

    const open = await this.challenges.findOpenByUserIdWithLock(userId);
    // Again under the lock: a parallel login may have sent a letter after the first check.
    this.throwIfCoolingDown(open);
    const now = new Date();
    if (open) {
      await this.challenges.consume(open.id, LoginChallengeConsumedReason.Replaced, now);
    }
    return this.challenges.create(userId, method, secretHash, now);
  }

  private throwIfCoolingDown(open: LoginChallenge | null): void {
    const waitSeconds = open ? secondsUntilResend(open.lastSentAt, new Date()) : 0;
    if (open && waitSeconds > 0) {
      this.audit.challengeRejected('cooldown', refOf(open));
      throw new ResendCooldownException(waitSeconds);
    }
  }

  /** The pause is not reset on failure (course): resend or a new login after it sends again. */
  private async sendLetter(
    email: string,
    challenge: LoginChallenge,
    secret: string,
  ): Promise<void> {
    const letter = loginConfirmationEmail({
      to: email,
      method: challenge.method,
      attemptId: challenge.id,
      secret,
      confirmUrl: this.settings.confirmUrl,
    });
    try {
      await this.mail.send(letter);
    } catch (error) {
      this.audit.challengeEmailFailed(refOf(challenge), errorCodeOf(error));
      throw new LoginConfirmationEmailNotSentException(
        challenge,
        secondsUntilResend(challenge.lastSentAt, new Date()),
      );
    }
  }
}
