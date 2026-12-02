import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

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
import { RegistrationChallenge } from './registration-challenge.entity';
import { MAX_ATTEMPTS, RegistrationChallengesService } from './registration-challenges.service';
import { RegistrationSettings } from './registration-settings';
import { ConfirmationStrategy } from './strategies/confirmation.strategy';
import { MagicLinkStrategy } from './strategies/magic-link.strategy';
import { OtpStrategy } from './strategies/otp.strategy';

/** For the log only: the client always gets one generic 400. */
type InvalidReason = 'not_found' | 'consumed' | 'method_mismatch' | 'expired' | 'wrong_code';

/** Returned, not thrown: a throw inside @Transactional would roll back `attempts + 1`. */
type ConfirmOutcome =
  | { kind: 'confirmed'; user: User; challenge: RegistrationChallenge }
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
    private readonly challengesService: RegistrationChallengesService,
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
    const { user, challenge } = await this.createPendingWithChallenge(
      dto.email,
      passwordHash,
      strategy.method,
      this.secrets.hash(secret),
    );
    this.logger.log({
      message: `Registration pending confirmation: userId=${user.id}`,
      userId: user.id,
      attemptId: challenge.id,
      method: challenge.method,
    });

    // After COMMIT: a rollback cannot recall a letter that already went out.
    await this.sendOrRelease(user, challenge, secret, strategy);

    return ConfirmationRequiredResponseDto.fromChallenge(challenge);
  }

  /** Ignores the confirmation flag: an already issued attempt can always be finished. */
  async confirm(body: ConfirmBody): Promise<RegisterResponseDto> {
    const outcome = await this.confirmInTransaction(body);

    switch (outcome.kind) {
      case 'confirmed': {
        const { user, challenge } = outcome;
        this.logger.log({
          message: `Registration confirmed: userId=${user.id}`,
          userId: user.id,
          attemptId: challenge.id,
          method: challenge.method,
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
    const challenge = byLink
      ? await this.challengesService.findByHashForUpdate(this.secrets.hash(body.token))
      : await this.challengesService.findByIdForUpdate(body.attemptId);
    // After the lock: a request that waited for it must not use its arrival time.
    const now = new Date();

    if (!challenge) {
      // attemptId is not a secret (logged to link probes); a link token is never logged.
      return {
        kind: 'invalid',
        reason: 'not_found',
        attemptId: byLink ? undefined : body.attemptId,
      };
    }
    const attemptId = challenge.id;
    if (challenge.consumedAt) {
      return { kind: 'invalid', reason: 'consumed', attemptId };
    }
    if (challenge.method !== (byLink ? ConfirmationMethod.MagicLink : ConfirmationMethod.Otp)) {
      return { kind: 'invalid', reason: 'method_mismatch', attemptId };
    }
    if (challenge.attempts >= MAX_ATTEMPTS) {
      return { kind: 'exhausted', attemptId };
    }
    if (challenge.expiresAt <= now) {
      return { kind: 'invalid', reason: 'expired', attemptId };
    }
    // A link was found by its hash, so it matches; a code is compared in constant time.
    if (!byLink && !this.secrets.matches(body.code, challenge.secretHash)) {
      await this.challengesService.recordFailure(attemptId);
      return { kind: 'invalid', reason: 'wrong_code', attemptId };
    }

    await this.challengesService.consume(attemptId, now);
    const user = await this.usersService.activate(challenge.userId);
    return { kind: 'confirmed', user, challenge };
  }

  /**
   * Both rows or none: a pending user without an attempt would be stuck (409 on register,
   * nothing to resend). @Transactional wraps the method itself, so `this.` calls go through it too.
   */
  @Transactional()
  private async createPendingWithChallenge(
    email: string,
    passwordHash: string,
    method: ConfirmationMethod,
    secretHash: string,
  ): Promise<{ user: User; challenge: RegistrationChallenge }> {
    const user = await this.usersService.create({
      email,
      passwordHash,
      status: UserStatus.Pending,
    });
    const challenge = await this.challengesService.create(user.id, method, secretHash, new Date());
    return { user, challenge };
  }

  /**
   * Sends the letter; on failure frees the booked send slot (resend works at once) and answers 503.
   * Shared with resend (step 6). Logs ids and method only: no email, code, token or SMTP message
   * (it may contain the address).
   */
  private async sendOrRelease(
    user: User,
    challenge: RegistrationChallenge,
    secret: string,
    strategy: ConfirmationStrategy,
  ): Promise<void> {
    const fields = { userId: user.id, attemptId: challenge.id, method: challenge.method };

    try {
      await this.mail.send(strategy.buildEmail(user.email, secret));
    } catch (error) {
      this.logger.warn({
        message: `Confirmation email failed: userId=${user.id}`,
        ...fields,
        errorCode: errorCodeOf(error),
      });
      await this.releaseSendSlot(challenge.id, fields);
      throw new ServiceUnavailableException('Confirmation email could not be sent');
    }

    this.logger.log({ message: `Confirmation sent: userId=${user.id}`, ...fields });
  }

  /**
   * Best effort: if the DB fails here too, the client must still get 503 (not 500),
   * and the booking simply expires after the cooldown.
   */
  private async releaseSendSlot(id: string, fields: Record<string, unknown>): Promise<void> {
    try {
      await this.challengesService.releaseSendSlot(id);
    } catch (error) {
      this.logger.warn({
        message: `Send slot not released, resend waits for the cooldown: attemptId=${id}`,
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
