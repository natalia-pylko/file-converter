import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { generateSecret } from '@/core/email-challenge/challenge-secrets';
import { ResendCooldownException } from '@/core/email-challenge/email-challenge.exceptions';
import { secondsUntilResend } from '@/core/email-challenge/email-challenge.policy';
import { errorCodeOf } from '@/core/logging/error-code';
import { MailService } from '@/core/mail/mail.service';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';

import { UserStatus } from '../user-status.enum';
import { EmailTakenException } from '../users.exceptions';
import { UsersService } from '../users.service';
import { EmailChangeConsumedReason } from './challenge/email-change-consumed-reason.enum';
import { EmailChangeChallenge } from './challenge/email-change-challenge.entity';
import { EmailChangeChallengesRepository } from './challenge/email-change-challenges.repository';
import { EmailChangeAcceptedDto } from './dto/email-change-accepted.dto';
import { emailChangeConfirmationEmail } from './email-change-mail';
import { EmailChangeMailLimiter } from './email-change-mail.limiter';
import { EmailChangeSecretService } from './email-change-secret.service';
import { EmailChangeSettings } from './email-change-settings';
import { EmailChangeAudit } from './email-change.audit';
import {
  EmailChangeMailLimitException,
  EmailChangeNotSentException,
  SameEmailException,
} from './email-change.exceptions';
import type { EmailChangeLogFields } from './email-change.types';

/**
 * Self email change (course 3.1.5, 1.3.2–1.3.3). Lock order everywhere: user row → challenge row
 * (PATCH takes the RBAC policy before both). Letters go out only after COMMIT.
 */
@Injectable()
export class EmailChangeService {
  constructor(
    private readonly challenges: EmailChangeChallengesRepository,
    private readonly users: UsersService,
    private readonly secrets: EmailChangeSecretService,
    private readonly settings: EmailChangeSettings,
    private readonly mailLimiter: EmailChangeMailLimiter,
    private readonly mail: MailService,
    private readonly audit: EmailChangeAudit,
  ) {}

  /** `newEmail` is already normalized by the DTO. The caller checked that userId is the actor. */
  async start(userId: string, newEmail: string): Promise<EmailChangeAcceptedDto> {
    const method = this.settings.method;
    const secret = generateSecret(method);
    const challenge = await this.replaceOpenChallenge(
      userId,
      newEmail,
      method,
      this.secrets.hash(secret),
    );
    this.audit.created(fieldsOf(challenge));

    // After COMMIT: a rollback cannot recall a letter that already went out.
    await this.sendLetter(challenge, secret);
    return EmailChangeAcceptedDto.of(challenge);
  }

  @Transactional()
  private async replaceOpenChallenge(
    userId: string,
    newEmail: string,
    method: EmailChangeChallenge['method'],
    secretHash: string,
  ): Promise<EmailChangeChallenge> {
    const user = await this.users.findStatusByIdWithLock(userId);
    if (user?.status !== UserStatus.Active) {
      // Blocked after the guard read the status: the session is over.
      this.audit.rejected('user_inactive', { userId });
      throw new InvalidSessionException();
    }
    if (newEmail === user.email) {
      this.audit.rejected('same_email', { userId });
      throw new SameEmailException();
    }
    // Early answer only: UNIQUE on users.email decides at confirm.
    if (await this.users.isEmailTaken(newEmail)) {
      this.audit.rejected('email_taken', { userId });
      throw new EmailTakenException();
    }

    const open = await this.challenges.findOpenByUserIdWithLock(userId);
    // After the locks: a request that waited for them must not use its arrival time.
    const now = new Date();
    this.throwIfCoolingDown(open, now);
    // Counted before the write: a failed write or SMTP burns a slot, but a challenge never exists without its count.
    await this.hitMailLimit(userId, open);

    if (open) {
      await this.challenges.consume(open.id, EmailChangeConsumedReason.Replaced, now);
    }
    return this.challenges.create(userId, newEmail, method, secretHash, now);
  }

  /** Nothing is written before this: a throw rolls nothing back. */
  private throwIfCoolingDown(challenge: EmailChangeChallenge | null, now: Date): void {
    const waitSeconds = challenge ? secondsUntilResend(challenge.lastSentAt, now) : 0;
    if (challenge && waitSeconds > 0) {
      this.audit.rejected('cooldown', fieldsOf(challenge));
      throw new ResendCooldownException(waitSeconds);
    }
  }

  private async hitMailLimit(userId: string, open: EmailChangeChallenge | null): Promise<void> {
    try {
      await this.mailLimiter.hit(userId);
    } catch (error) {
      // Redis down is a 503 logged by the filter, not a refusal of this user.
      if (error instanceof EmailChangeMailLimitException) {
        this.audit.rejected('mail_limit', open ? fieldsOf(open) : { userId });
      }
      throw error;
    }
  }

  /** The pause is not reset on failure: resend after it sends again (course 1.3.2). */
  private async sendLetter(challenge: EmailChangeChallenge, secret: string): Promise<void> {
    const letter = emailChangeConfirmationEmail({
      to: challenge.newEmail,
      method: challenge.method,
      challengeId: challenge.id,
      secret,
      confirmUrl: this.settings.confirmUrl,
    });
    try {
      await this.mail.send(letter);
    } catch (error) {
      this.audit.emailFailed(fieldsOf(challenge), errorCodeOf(error));
      throw new EmailChangeNotSentException(
        challenge,
        secondsUntilResend(challenge.lastSentAt, new Date()),
      );
    }
  }
}

function fieldsOf(challenge: EmailChangeChallenge): EmailChangeLogFields {
  return { userId: challenge.userId, challengeId: challenge.id, method: challenge.method };
}
