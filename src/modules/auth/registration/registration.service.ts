import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { MailService } from '@/core/mail/mail.service';
import { PasswordService } from '@/modules/auth/password/password.service';
import { User } from '@/modules/users/user.entity';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { ConfirmationMethod } from './confirmation-method.enum';
import { ConfirmationSecretService } from './confirmation-secret.service';
import { ConfirmationRequiredResponseDto } from './dto/confirmation-required-response.dto';
import { RegisterDto } from './dto/register.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { RegistrationChallenge } from './registration-challenge.entity';
import { RegistrationChallengesService } from './registration-challenges.service';
import { RegistrationSettings } from './registration-settings';
import { ConfirmationStrategy } from './strategies/confirmation.strategy';
import { MagicLinkStrategy } from './strategies/magic-link.strategy';
import { OtpStrategy } from './strategies/otp.strategy';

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
