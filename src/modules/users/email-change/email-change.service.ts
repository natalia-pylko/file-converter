import { HttpException, Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { generateSecret } from '@/core/email-challenge/challenge-secrets';
import {
  ConfirmationAttemptsExhaustedException,
  InvalidConfirmationException,
  ResendCooldownException,
} from '@/core/email-challenge/email-challenge.exceptions';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { MAX_ATTEMPTS, secondsUntilResend } from '@/core/email-challenge/email-challenge.policy';
import { parseLinkToken } from '@/core/email-challenge/link-token';
import { errorCodeOf } from '@/core/logging/error-code';
import { MailService } from '@/core/mail/mail.service';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { LoginChallengeRevoker } from '@/modules/auth/login/confirmation/challenge/login-challenge.revoker';

import { ChallengeNotSentException } from '../common/challenge/challenge-not-sent.exception';
import { ChallengeAcceptedDto } from '../common/challenge/dto/challenge-accepted.dto';
import type { ConfirmChallengeBody } from '../common/challenge/dto/confirm-challenge-body';
import { LetterLimiter } from '../common/challenge/letter-limiter';
import { projectSafeProfile } from '../common/project-safe-profile';
import { SafeProfileDto } from '../common/safe-profile.dto';
import { UsersSettings } from '../common/users-settings';
import { DeletionChallengeRevoker } from '../deletion/challenge/deletion-challenge.revoker';
import { UserStatus } from '../user-status.enum';
import { EmailTakenException } from '../users.exceptions';
import { UsersService } from '../users.service';
import { EmailChangeChallenge } from './challenge/email-change-challenge.entity';
import { consumedRejection, rejectionOf } from './challenge/email-change-challenge.policy';
import { EmailChangeChallengesRepository } from './challenge/email-change-challenges.repository';
import { EmailChangeConsumedReason } from './challenge/email-change-consumed-reason.enum';
import { emailChangeConfirmationEmail } from './email-change-mail';
import { EmailChangeSecretService } from './email-change-secret.service';
import { EmailChangeSettings } from './email-change-settings';
import { EmailChangeAudit } from './email-change.audit';
import {
  EmailChangeClosedException,
  EmailChangeMailLimitException,
  SameEmailException,
} from './email-change.exceptions';
import type {
  EmailChangeLogFields,
  EmailChangeRefusal,
  EmailChangeRejection,
} from './email-change.types';

/** What a rule says about a locked challenge; null = go on. */
type ChallengeRule = (challenge: EmailChangeChallenge, now: Date) => EmailChangeRejection | null;

interface LockedChallenge {
  kind: 'locked';
  challenge: EmailChangeChallenge;
  now: Date;
}

interface ConfirmInput {
  challengeId: string;
  secret: string;
  method: ConfirmationMethod;
}

interface Confirmed {
  kind: 'confirmed';
  row: NonNullable<Awaited<ReturnType<UsersService['findProfileByIdWithLock']>>>;
  fields: EmailChangeLogFields;
}

interface Resent {
  kind: 'resent';
  challenge: EmailChangeChallenge;
  secret: string;
}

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
    private readonly mailLimiter: LetterLimiter,
    private readonly mail: MailService,
    private readonly audit: EmailChangeAudit,
    private readonly usersSettings: UsersSettings,
    private readonly loginChallenges: LoginChallengeRevoker,
    private readonly deletionChallenges: DeletionChallengeRevoker,
  ) {}

  /** `newEmail` is already normalized by the DTO. The caller checked that userId is the actor. */
  async start(userId: string, newEmail: string): Promise<ChallengeAcceptedDto> {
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
    return ChallengeAcceptedDto.of(challenge);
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

  /** Same challenge, same method and address, new secret (course 1.3.2 resend). */
  async resend(userId: string, challengeId: string): Promise<ChallengeAcceptedDto> {
    const outcome = await this.resendInTransaction(userId, challengeId);
    if (outcome.kind !== 'resent') {
      throw this.refused(outcome);
    }
    const { challenge, secret } = outcome;
    this.audit.resent(fieldsOf(challenge));

    // After COMMIT, as in start: the new hash stays even if SMTP fails, the pause is not reset.
    await this.sendLetter(challenge, secret);
    return ChallengeAcceptedDto.of(challenge);
  }

  @Transactional()
  private async resendInTransaction(
    userId: string,
    challengeId: string,
  ): Promise<Resent | EmailChangeRefusal> {
    const locked = await this.lockChallenge(userId, challengeId, consumedRejection);
    if (locked.kind !== 'locked') {
      return locked;
    }
    const { challenge, now } = locked;
    // Taken since the start (registration or admin PATCH): never mail a code to someone else's box.
    if (await this.users.isEmailTaken(challenge.newEmail)) {
      await this.challenges.consume(challenge.id, EmailChangeConsumedReason.EmailConflict, now);
      return { kind: 'conflict', reason: 'email_conflict', fields: fieldsOf(challenge) };
    }
    // Nothing is written yet: these throws roll nothing back.
    this.throwIfCoolingDown(challenge, now);
    await this.hitMailLimit(userId, challenge);

    const secret = generateSecret(challenge.method);
    const secretHash = this.secrets.hash(secret);
    // One UPDATE: the old code stops working in the same commit.
    await this.challenges.replaceSecret(challenge.id, secretHash, now);
    return {
      kind: 'resent',
      challenge: { ...challenge, secretHash, lastSentAt: now, attempts: 0 },
      secret,
    };
  }

  /** Code or link with the same session (course 1.3.3): the email changes in this transaction. */
  async confirm(userId: string, body: ConfirmChallengeBody): Promise<SafeProfileDto> {
    const outcome = await this.confirmInTransaction(userId, inputOf(body));
    if (outcome.kind !== 'confirmed') {
      throw this.refused(outcome);
    }
    this.audit.confirmed(outcome.fields);
    return projectSafeProfile(outcome.row, this.usersSettings.publicApiBaseUrl);
  }

  /** Challenge rules first (no writes), then the user, then the secret, then the write. */
  @Transactional()
  private async confirmInTransaction(
    userId: string,
    input: ConfirmInput,
  ): Promise<Confirmed | EmailChangeRefusal> {
    const locked = await this.lockChallenge(userId, input.challengeId, (challenge, now) =>
      rejectionOf(challenge, input.method, now),
    );
    if (locked.kind !== 'locked') {
      return locked;
    }
    const { challenge, now } = locked;
    const fields = fieldsOf(challenge);
    if (!this.secrets.matches(input.secret, challenge.secretHash)) {
      return { kind: 'invalid', reason: await this.countWrongTry(challenge, now), fields };
    }

    try {
      await this.users.changeEmail(userId, challenge.newEmail);
    } catch (error) {
      if (!(error instanceof EmailTakenException)) {
        throw error;
      }
      // Only the UPDATE was rolled back (savepoint): the closed challenge commits, a retry gets 409.
      await this.challenges.consume(challenge.id, EmailChangeConsumedReason.EmailConflict, now);
      return { kind: 'conflict', reason: 'email_conflict', fields };
    }
    await this.challenges.consume(challenge.id, EmailChangeConsumedReason.Confirmed, now);
    // A login or deletion code sent to the old address must not work after the change.
    await this.loginChallenges.revokeForEmailChange(userId);
    await this.deletionChallenges.revokeForEmailChange(userId);
    // Same transaction, row still locked: reads the new `updated_at` set by the database.
    const row = await this.users.findProfileByIdWithLock(userId);
    if (!row) {
      throw new Error('User row vanished under its own lock');
    }
    return { kind: 'confirmed', row, fields };
  }

  /**
   * Inside the caller's transaction. Only codes count: a 43-char link secret can't be guessed in
   * 5 tries. The 5th wrong code is still a 400, and it closes the challenge in the same commit.
   */
  private async countWrongTry(
    challenge: EmailChangeChallenge,
    now: Date,
  ): Promise<'wrong_secret' | 'attempts_exhausted'> {
    if (challenge.method !== ConfirmationMethod.Otp) {
      return 'wrong_secret';
    }
    await this.challenges.incrementAttempts(challenge.id);
    if (challenge.attempts + 1 < MAX_ATTEMPTS) {
      return 'wrong_secret';
    }
    await this.challenges.consume(challenge.id, EmailChangeConsumedReason.AttemptsExhausted, now);
    return 'attempts_exhausted';
  }

  /**
   * Inside the caller's transaction: locks user → own challenge, applies the rule, and closes the
   * challenge of a user who is no longer active (course 1.3.3 step 5).
   */
  private async lockChallenge(
    userId: string,
    challengeId: string,
    rule: ChallengeRule,
  ): Promise<LockedChallenge | EmailChangeRefusal> {
    const user = await this.users.findStatusByIdWithLock(userId);
    const challenge = await this.challenges.findOwnWithLock(challengeId, userId);
    // After the locks: a request that waited for them must not use its arrival time.
    const now = new Date();
    if (!challenge) {
      return { kind: 'invalid', reason: 'not_found', fields: { userId, challengeId } };
    }
    const rejection = rule(challenge, now);
    if (rejection) {
      return { ...rejection, fields: fieldsOf(challenge) };
    }
    if (user?.status !== UserStatus.Active) {
      await this.challenges.consume(challenge.id, EmailChangeConsumedReason.UserInactive, now);
      return { kind: 'inactive', reason: 'user_inactive', fields: fieldsOf(challenge) };
    }
    return { kind: 'locked', challenge, now };
  }

  /** Logs the refusal and picks its answer: 400, 429, 409, or 401 for a user no longer active. */
  private refused(refusal: EmailChangeRefusal): HttpException {
    this.audit.rejected(refusal.reason, refusal.fields);
    switch (refusal.kind) {
      case 'invalid':
        return new InvalidConfirmationException();
      case 'exhausted':
        return new ConfirmationAttemptsExhaustedException();
      case 'conflict':
        return new EmailChangeClosedException();
      case 'inactive':
        return new InvalidSessionException();
    }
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
    // Redis down throws a 503 logged by the filter, not a refusal of this user.
    const hit = await this.mailLimiter.hit('email-change', userId);
    if (!hit.allowed) {
      this.audit.rejected('mail_limit', open ? fieldsOf(open) : { userId });
      throw new EmailChangeMailLimitException(hit.retryAfterSeconds);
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
      throw new ChallengeNotSentException(
        challenge,
        secondsUntilResend(challenge.lastSentAt, new Date()),
      );
    }
  }
}

function fieldsOf(challenge: EmailChangeChallenge): EmailChangeLogFields {
  return { userId: challenge.userId, challengeId: challenge.id, method: challenge.method };
}

function inputOf(body: ConfirmChallengeBody): ConfirmInput {
  if ('token' in body) {
    return { ...parseLinkToken(body.token), method: ConfirmationMethod.MagicLink };
  }
  return { challengeId: body.challengeId, secret: body.code, method: ConfirmationMethod.Otp };
}
