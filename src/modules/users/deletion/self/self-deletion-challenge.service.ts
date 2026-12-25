import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { generateSecret } from '@/core/email-challenge/challenge-secrets';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { ResendCooldownException } from '@/core/email-challenge/email-challenge.exceptions';
import { secondsUntilResend } from '@/core/email-challenge/email-challenge.policy';
import { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import { errorCodeOf } from '@/core/logging/error-code';
import { MailService } from '@/core/mail/mail.service';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';

import { ChallengeNotSentException } from '../../common/challenge/challenge-not-sent.exception';
import { ChallengeAcceptedDto } from '../../common/challenge/dto/challenge-accepted.dto';
import { LetterLimiter } from '../../common/challenge/letter-limiter';
import { UserStatus } from '../../user-status.enum';
import { UsersService } from '../../users.service';
import { DeletionChallenge } from '../challenge/deletion-challenge.entity';
import { consumedRejection } from '../challenge/deletion-challenge.policy';
import { DeletionChallengesRepository } from '../challenge/deletion-challenges.repository';
import { DeletionConsumedReason } from '../challenge/deletion-consumed-reason.enum';
import { DeletionAudit } from '../deletion.audit';
import {
  DeletionAlreadyStartedException,
  DeletionMailLimitException,
  DeletionNotReadyException,
} from '../deletion.exceptions';
import { DeletionJobsRepository } from '../job/deletion-jobs.repository';
import { toDeletionFailure } from '../to-deletion-failure';
import { DeletionSecretService } from './deletion-secret.service';
import { selfDeletionConfirmationEmail } from './self-deletion-mail';
import { SelfDeletionSettings } from './self-deletion-settings';
import { SelfDeletionAudit } from './self-deletion.audit';
import type { SelfDeletionRefusal } from './self-deletion.types';
import { toRefusalException } from './to-refusal-exception';

interface ChallengeToSend {
  challenge: DeletionChallenge;
  /** Read under the user lock: the address the user has now. */
  email: string;
}

interface Resent extends ChallengeToSend {
  kind: 'resent';
  secret: string;
}

/**
 * The letter part of a self deletion (course 3.1.6, 1.3.1). Lock order: user → challenge → job.
 * Letters go out only after COMMIT.
 */
@Injectable()
export class SelfDeletionChallengeService {
  constructor(
    private readonly users: UsersService,
    private readonly challenges: DeletionChallengesRepository,
    private readonly jobs: DeletionJobsRepository,
    private readonly secrets: DeletionSecretService,
    private readonly settings: SelfDeletionSettings,
    private readonly letterLimiter: LetterLimiter,
    private readonly mail: MailService,
    private readonly audit: SelfDeletionAudit,
    private readonly deletionAudit: DeletionAudit,
    private readonly coverage: UserDataCoverageCheck,
  ) {}

  /** The caller checked that userId is the actor. */
  async start(userId: string): Promise<ChallengeAcceptedDto> {
    this.assertReady();
    const { method } = this.settings;
    const secret = generateSecret(method);
    const created = await this.writeSafely(() =>
      this.replaceOpenChallenge(userId, method, this.secrets.hash(secret)),
    );
    this.audit.created(method);

    // After COMMIT: a rollback cannot recall a letter that already went out.
    await this.sendLetter(created, secret);
    return ChallengeAcceptedDto.of(created.challenge);
  }

  @Transactional()
  private async replaceOpenChallenge(
    userId: string,
    method: ConfirmationMethod,
    secretHash: string,
  ): Promise<ChallengeToSend> {
    const user = await this.users.findStatusByIdWithLock(userId);
    const open = await this.challenges.findOpenByUserIdWithLock(userId);
    if (await this.jobs.findByUserIdWithLock(userId)) {
      this.audit.rejected('job_exists');
      throw new DeletionAlreadyStartedException();
    }
    if (user?.status !== UserStatus.Active) {
      // Blocked after the guard read the status: the session is over.
      this.audit.rejected('user_inactive');
      throw new InvalidSessionException();
    }
    // After the locks: a request that waited for them must not use its arrival time.
    const now = new Date();
    this.throwIfCoolingDown(open, now);
    // Counted before the write: a failed write or SMTP burns a slot, but a challenge never exists without its count.
    await this.hitMailLimit(userId);

    if (open) {
      await this.challenges.consume(open.id, DeletionConsumedReason.Replaced, now);
    }
    const challenge = await this.challenges.create(userId, method, secretHash, now);
    return { challenge, email: user.email };
  }

  /** Same challenge and method, a new secret to the current address. */
  async resend(userId: string, challengeId: string): Promise<ChallengeAcceptedDto> {
    this.assertReady();
    const outcome = await this.writeSafely(() => this.resendInTransaction(userId, challengeId));
    if (outcome.kind !== 'resent') {
      this.audit.rejected(outcome.reason);
      throw toRefusalException(outcome.kind);
    }
    this.audit.resent(outcome.challenge.method);

    // After COMMIT, as in start: the new hash stays even if SMTP fails, the pause is not reset.
    await this.sendLetter(outcome, outcome.secret);
    return ChallengeAcceptedDto.of(outcome.challenge);
  }

  @Transactional()
  private async resendInTransaction(
    userId: string,
    challengeId: string,
  ): Promise<Resent | SelfDeletionRefusal> {
    const user = await this.users.findStatusByIdWithLock(userId);
    const challenge = await this.challenges.findOwnWithLock(challengeId, userId);
    // After the locks: a request that waited for them must not use its arrival time.
    const now = new Date();
    if (!challenge) {
      return { kind: 'invalid', reason: 'not_found' };
    }
    const rejection = consumedRejection(challenge);
    if (rejection) {
      return rejection;
    }
    if (user?.status !== UserStatus.Active) {
      await this.challenges.consume(challenge.id, DeletionConsumedReason.UserInactive, now);
      return { kind: 'inactive', reason: 'user_inactive' };
    }
    this.throwIfCoolingDown(challenge, now);
    await this.hitMailLimit(userId);

    const secret = generateSecret(challenge.method);
    // One UPDATE: the old code stops working in the same commit.
    await this.challenges.replaceSecret(challenge.id, this.secrets.hash(secret), now);
    return {
      kind: 'resent',
      challenge: { ...challenge, lastSentAt: now },
      email: user.email,
      secret,
    };
  }

  /** Before the letter: a deletion that no eraser set can finish must not be offered. */
  private assertReady(): void {
    if (this.coverage.tablesWithoutEraser().length > 0) {
      this.deletionAudit.notReady('self_deletion');
      throw new DeletionNotReadyException();
    }
  }

  /** Nothing is written before this: a throw rolls nothing back. */
  private throwIfCoolingDown(challenge: DeletionChallenge | null, now: Date): void {
    const waitSeconds = challenge ? secondsUntilResend(challenge.lastSentAt, now) : 0;
    if (waitSeconds > 0) {
      this.audit.rejected('cooldown');
      throw new ResendCooldownException(waitSeconds);
    }
  }

  private async hitMailLimit(userId: string): Promise<void> {
    // Redis down throws a 503 logged by the filter, not a refusal of this user.
    const hit = await this.letterLimiter.hit('deletion', userId);
    if (!hit.allowed) {
      this.audit.rejected('mail_limit');
      throw new DeletionMailLimitException(hit.retryAfterSeconds);
    }
  }

  private async writeSafely<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      throw toDeletionFailure(error, (cause) => this.audit.challengeFailed(cause));
    }
  }

  /** The pause is not reset on failure: resend after it sends again. */
  private async sendLetter({ challenge, email }: ChallengeToSend, secret: string): Promise<void> {
    const letter = selfDeletionConfirmationEmail({
      to: email,
      method: challenge.method,
      challengeId: challenge.id,
      secret,
      confirmUrl: this.settings.confirmUrl,
    });
    try {
      await this.mail.send(letter);
    } catch (error) {
      this.audit.letterFailed(challenge.method, errorCodeOf(error));
      throw new ChallengeNotSentException(
        challenge,
        secondsUntilResend(challenge.lastSentAt, new Date()),
      );
    }
  }
}
