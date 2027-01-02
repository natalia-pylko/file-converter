import { Injectable, Logger } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { errorCodeOf } from '@/core/logging/error-code';
import { MailService } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { ConfirmationRequiredResponseDto } from '@/core/email-challenge/confirmation-required-response.dto';
import {
  ConfirmationAttemptsExhaustedException,
  ConfirmationEmailNotSentException,
  InvalidConfirmationException,
  ResendCooldownException,
} from '@/core/email-challenge/email-challenge.exceptions';
import { MAX_ATTEMPTS, secondsUntilResend } from '@/core/email-challenge/email-challenge.policy';
import { PasswordService } from '@/modules/auth/password/password.service';
import { DefaultRoleAssigner } from '@/modules/rbac/bootstrap/default-role.assigner';
import { User } from '@/modules/users/user.entity';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { ConfirmationSecretService } from './email-confirmation/confirmation-secret.service';
import type { ConfirmBody } from './dto/confirm-body';
import { RegisterDto } from './dto/register.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { ResendDto } from './dto/resend.dto';
import { EmailConfirmation } from './email-confirmation/email-confirmation.entity';
import { NoPendingConfirmationException } from './email-confirmation/email-confirmation.exceptions';
import { EmailConfirmationsService } from './email-confirmation/email-confirmations.service';
import { RegistrationSettings } from './registration-settings';
import { ConfirmationStrategy } from './strategies/confirmation.strategy';
import { MagicLinkStrategy } from './strategies/magic-link.strategy';
import { OtpStrategy } from './strategies/otp.strategy';

/** For the log only: the client always gets one generic 400. */
type InvalidReason =
  | 'not_found'
  | 'already_used'
  | 'method_mismatch'
  | 'expired'
  | 'wrong_code'
  | 'user_not_pending';

/** Returned, not thrown: a throw inside @Transactional would roll back `attempts + 1`. */
type ConfirmOutcome =
  | { kind: 'confirmed'; user: User; confirmation: EmailConfirmation }
  | { kind: 'invalid'; reason: InvalidReason; attemptId?: string }
  | { kind: 'exhausted'; attemptId: string };

@Injectable()
export class RegistrationService {
  private readonly logger = new Logger(RegistrationService.name);
  private readonly strategies: Record<ConfirmationMethod, ConfirmationStrategy>;

  constructor(
    private readonly usersService: UsersService,
    private readonly passwordService: PasswordService,
    private readonly confirmationsService: EmailConfirmationsService,
    private readonly secrets: ConfirmationSecretService,
    private readonly mail: MailService,
    private readonly settings: RegistrationSettings,
    private readonly defaultRole: DefaultRoleAssigner,
    otp: OtpStrategy,
    magicLink: MagicLinkStrategy,
  ) {
    this.strategies = {
      [ConfirmationMethod.Otp]: otp,
      [ConfirmationMethod.MagicLink]: magicLink,
    };
  }

  async register(dto: RegisterDto): Promise<RegisterResponseDto | ConfirmationRequiredResponseDto> {
    // Outside any transaction: argon2 is slow, a DB connection must not wait for it.
    const passwordHash = await this.passwordService.hash(dto.password);

    if (!this.settings.confirmationEnabled) {
      // 409 and other failures are logged by the global HttpExceptionFilter.
      const user = await this.createActiveUser(dto.email, passwordHash);
      // Never log the password, its hash or the request body.
      this.logger.log({ message: `Registration succeeded: userId=${user.id}`, userId: user.id });
      return RegisterResponseDto.fromUser(user);
    }

    const strategy = this.strategies[this.settings.method];
    const secret = strategy.generateSecret();
    const { user, confirmation } = await this.createPendingUserWithConfirmation(
      dto.email,
      passwordHash,
      strategy.method,
      this.secrets.hash(secret),
    );
    this.logger.log({
      message: `Registration pending confirmation: userId=${user.id}`,
      userId: user.id,
      attemptId: confirmation.id,
      method: confirmation.method,
    });

    // After COMMIT: a rollback cannot recall a letter that already went out.
    await this.sendConfirmationEmail(user, confirmation, secret, strategy);

    return ConfirmationRequiredResponseDto.of(confirmation);
  }

  /** Ignores the confirmation flag: an already issued attempt can always be finished. */
  async confirm(body: ConfirmBody): Promise<RegisterResponseDto> {
    const outcome = await this.confirmInTransaction(body);

    switch (outcome.kind) {
      case 'confirmed': {
        const { user, confirmation } = outcome;
        this.logger.log({
          message: `Registration confirmed: userId=${user.id}`,
          userId: user.id,
          attemptId: confirmation.id,
          method: confirmation.method,
        });
        return RegisterResponseDto.fromUser(user);
      }
      case 'exhausted':
        this.logger.warn({
          message: `Confirmation rejected: attempts exhausted, attemptId=${outcome.attemptId}`,
          attemptId: outcome.attemptId,
          reason: 'exhausted',
        });
        throw new ConfirmationAttemptsExhaustedException();
      case 'invalid':
        this.logger.warn({
          message: `Confirmation rejected: ${outcome.reason}`,
          attemptId: outcome.attemptId,
          reason: outcome.reason,
        });
        throw new InvalidConfirmationException();
    }
  }

  /** Check order matters: an expired attempt must not count as a wrong code. */
  @Transactional()
  private async confirmInTransaction(body: ConfirmBody): Promise<ConfirmOutcome> {
    const byLink = 'token' in body;
    const confirmation = byLink
      ? await this.confirmationsService.findByLinkTokenWithLock(this.secrets.hash(body.token))
      : await this.confirmationsService.findByIdWithLock(body.attemptId);
    // After the lock: a request that waited for it must not use its arrival time.
    const now = new Date();

    if (!confirmation) {
      // attemptId is not a secret (logged to link probes); a link token is never logged.
      return {
        kind: 'invalid',
        reason: 'not_found',
        attemptId: byLink ? undefined : body.attemptId,
      };
    }
    const attemptId = confirmation.id;
    if (confirmation.usedAt) {
      return { kind: 'invalid', reason: 'already_used', attemptId };
    }
    if (confirmation.method !== (byLink ? ConfirmationMethod.MagicLink : ConfirmationMethod.Otp)) {
      return { kind: 'invalid', reason: 'method_mismatch', attemptId };
    }
    if (confirmation.attempts >= MAX_ATTEMPTS) {
      return { kind: 'exhausted', attemptId };
    }
    if (confirmation.expiresAt <= now) {
      return { kind: 'invalid', reason: 'expired', attemptId };
    }
    // A link was found by its hash, so it matches; a code is compared in constant time.
    if (!byLink && !this.secrets.matches(body.code, confirmation.secretHash)) {
      await this.confirmationsService.incrementFailedAttempts(attemptId);
      return { kind: 'invalid', reason: 'wrong_code', attemptId };
    }

    // Policy before the user row, like every writer that touches both (see DefaultRoleAssigner.lockPolicy).
    await this.defaultRole.lockPolicy();
    await this.confirmationsService.markUsed(attemptId, now);
    const user = await this.usersService.activatePending(confirmation.userId);
    if (!user) {
      return { kind: 'invalid', reason: 'user_not_pending', attemptId };
    }
    await this.defaultRole.assign(user.id);
    return { kind: 'confirmed', user, confirmation };
  }

  /** The `user` role commits with the account: a failure leaves neither. */
  @Transactional()
  private async createActiveUser(email: string, passwordHash: string): Promise<User> {
    const user = await this.usersService.create({ email, passwordHash, status: UserStatus.Active });
    await this.defaultRole.assign(user.id);
    return user;
  }

  /** Same attemptId, new secret by the attempt's own method (not the current setting). */
  async resend(dto: ResendDto): Promise<ConfirmationRequiredResponseDto> {
    const { user, confirmation, secret, strategy } = await this.prepareResend(dto.email);

    // After COMMIT, like in register: the lock is not held while SMTP is slow.
    await this.sendConfirmationEmail(user, confirmation, secret, strategy);

    return ConfirmationRequiredResponseDto.of(confirmation);
  }

  /** Throwing is safe here: nothing is written before the checks pass. */
  @Transactional()
  private async prepareResend(email: string): Promise<{
    user: User;
    confirmation: EmailConfirmation;
    secret: string;
    strategy: ConfirmationStrategy;
  }> {
    const user = await this.usersService.findByEmail(email);
    const confirmation =
      user?.status === UserStatus.Pending
        ? await this.confirmationsService.findByUserIdWithLock(user.id)
        : null;

    // usedAt: a parallel confirm may have activated the user after the read above.
    if (!user || !confirmation || confirmation.usedAt) {
      // Unknown and active emails get the same 400; only the log tells them apart.
      this.logger.warn({
        message: user
          ? `Resend rejected: no pending confirmation, userId=${user.id}`
          : 'Resend rejected: unknown email',
        userId: user?.id,
        reason: user ? 'not_pending' : 'unknown_email',
      });
      throw new NoPendingConfirmationException();
    }

    // After the lock, as in confirm.
    const now = new Date();
    const waitSeconds = secondsUntilResend(confirmation.lastSentAt, now);
    if (waitSeconds > 0) {
      this.logger.warn({
        message: `Resend rejected: cooldown, attemptId=${confirmation.id}`,
        userId: user.id,
        attemptId: confirmation.id,
        reason: 'cooldown',
      });
      throw new ResendCooldownException(waitSeconds);
    }

    const strategy = this.strategies[confirmation.method];
    const secret = strategy.generateSecret();
    const updated = await this.confirmationsService.replaceSecret(
      confirmation,
      this.secrets.hash(secret),
      now,
    );
    return { user, confirmation: updated, secret, strategy };
  }

  /** Both rows or none: a pending user without an attempt could neither register nor resend. */
  @Transactional()
  private async createPendingUserWithConfirmation(
    email: string,
    passwordHash: string,
    method: ConfirmationMethod,
    secretHash: string,
  ): Promise<{ user: User; confirmation: EmailConfirmation }> {
    const user = await this.usersService.create({
      email,
      passwordHash,
      status: UserStatus.Pending,
    });
    const confirmation = await this.confirmationsService.create(
      user.id,
      method,
      secretHash,
      new Date(),
    );
    return { user, confirmation };
  }

  /** Logs ids only: the SMTP error message may contain the address. */
  private async sendConfirmationEmail(
    user: User,
    confirmation: EmailConfirmation,
    secret: string,
    strategy: ConfirmationStrategy,
  ): Promise<void> {
    const fields = { userId: user.id, attemptId: confirmation.id, method: confirmation.method };

    try {
      await this.mail.send(strategy.buildEmail(user.email, secret));
    } catch (error) {
      this.logger.warn({
        message: `Confirmation email failed: userId=${user.id}`,
        ...fields,
        errorCode: errorCodeOf(error),
      });
      await this.resetCooldown(confirmation, fields);
      throw new ConfirmationEmailNotSentException();
    }

    this.logger.log({ message: `Confirmation sent: userId=${user.id}`, ...fields });
  }

  /** Best effort: if the DB fails too, the client still gets 503 (not 500). */
  private async resetCooldown(
    confirmation: EmailConfirmation,
    fields: Record<string, unknown>,
  ): Promise<void> {
    if (!confirmation.lastSentAt) {
      return; // no cooldown to reset
    }
    try {
      await this.confirmationsService.resetCooldown(confirmation.id, confirmation.lastSentAt);
    } catch (error) {
      this.logger.warn({
        message: `Cooldown not reset, resend waits for it: attemptId=${confirmation.id}`,
        ...fields,
        errorCode: errorCodeOf(error),
      });
    }
  }
}
