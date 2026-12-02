import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { RetryAfterException } from '@/core/http/retry-after.exception';
import { MailService } from '@/core/mail/mail.service';
import { PasswordService } from '@/modules/auth/password/password.service';
import { User } from '@/modules/users/user.entity';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { ConfirmationMethod } from './confirmation-method.enum';
import { ConfirmationSecretService } from './confirmation-secret.service';
import type { ConfirmBody } from './dto/confirm-body.pipe';
import { ConfirmationRequiredResponseDto } from './dto/confirmation-required-response.dto';
import { RegisterDto } from './dto/register.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { ResendDto } from './dto/resend.dto';
import { EmailConfirmation } from './email-confirmation.entity';
import {
  MAX_ATTEMPTS,
  EmailConfirmationsService,
  secondsUntilResend,
} from './email-confirmations.service';
import { RegistrationSettings } from './registration-settings';
import { ConfirmationStrategy } from './strategies/confirmation.strategy';
import { MagicLinkStrategy } from './strategies/magic-link.strategy';
import { OtpStrategy } from './strategies/otp.strategy';

/** For the log only: the client always gets one generic 400. */
type InvalidReason = 'not_found' | 'already_used' | 'method_mismatch' | 'expired' | 'wrong_code';

/** Returned, not thrown: a throw inside @Transactional would roll back `attempts + 1`. */
type ConfirmOutcome =
  | { kind: 'confirmed'; user: User; confirmation: EmailConfirmation }
  | { kind: 'invalid'; reason: InvalidReason; attemptId?: string }
  | { kind: 'exhausted'; attemptId: string };

/**
 * Registration scenario. Confirmation off → active user, 201. On → pending user + attempt
 * in one transaction, then the letter (after COMMIT), 202; letter failed → 503, rows stay.
 * No session/tokens here: login is a separate module.
 */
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
      const user = await this.usersService.create({
        email: dto.email,
        passwordHash,
        status: UserStatus.Active,
      });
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

    return ConfirmationRequiredResponseDto.fromConfirmation(confirmation);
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
        throw new HttpException(
          'Too many invalid attempts, request a new code',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      case 'invalid':
        this.logger.warn({
          message: `Confirmation rejected: ${outcome.reason}`,
          attemptId: outcome.attemptId,
          reason: outcome.reason,
        });
        throw new BadRequestException('Invalid or expired confirmation');
    }
  }

  /** The check order matters (feature.md, decision 4): e.g. an expired attempt is not counted. */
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

    await this.confirmationsService.markUsed(attemptId, now);
    const user = await this.usersService.activate(confirmation.userId);
    return { kind: 'confirmed', user, confirmation };
  }

  /** Same attemptId, new secret by the attempt's own method (not the current setting). */
  async resend(dto: ResendDto): Promise<ConfirmationRequiredResponseDto> {
    const { user, confirmation, secret, strategy } = await this.prepareResend(dto.email);

    // After COMMIT, like in register: the lock is not held while SMTP is slow.
    await this.sendConfirmationEmail(user, confirmation, secret, strategy);

    return ConfirmationRequiredResponseDto.fromConfirmation(confirmation);
  }

  /**
   * Transactional half of resend: checks the email has a pending attempt and the cooldown passed,
   * then replaces the secret (old one stops working). Throwing is safe: nothing is written before.
   */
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
      throw new BadRequestException('No pending confirmation for this email');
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
      throw new RetryAfterException('A new letter can be sent once a minute', waitSeconds);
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

  /**
   * Both rows or none: a pending user without an attempt would be stuck (409 on register,
   * nothing to resend). @Transactional wraps the method itself, so `this.` calls go through it too.
   */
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

  /**
   * Shared by register and resend. If the letter fails, resets the cooldown
   * (resend works at once) and answers 503. Logs ids only: the SMTP message may contain the address.
   */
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
      throw new ServiceUnavailableException('Confirmation email could not be sent');
    }

    this.logger.log({ message: `Confirmation sent: userId=${user.id}`, ...fields });
  }

  /**
   * Best effort: if the DB fails here too, the client must still get 503 (not 500),
   * and the cooldown simply runs out.
   */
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

/**
 * Only the code (ECONNECTION, ETIMEDOUT, EENVELOPE, a Postgres SQLSTATE…), never the message:
 * SMTP messages may contain the address.
 */
function errorCodeOf(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String(error.code) : undefined;
}
