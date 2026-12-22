import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { MAX_ATTEMPTS } from '@/core/email-challenge/email-challenge.policy';
import { parseLinkToken } from '@/core/email-challenge/link-token';
import { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';

import type { ConfirmChallengeBody } from '../../common/challenge/dto/confirm-challenge-body';
import { UserStatus } from '../../user-status.enum';
import { DeletionChallenge } from '../challenge/deletion-challenge.entity';
import { rejectionOf } from '../challenge/deletion-challenge.policy';
import { DeletionChallengesRepository } from '../challenge/deletion-challenges.repository';
import { DeletionConsumedReason } from '../challenge/deletion-consumed-reason.enum';
import { DeletionAcceptance } from '../deletion-acceptance';
import { DeletionAudit } from '../deletion.audit';
import {
  DeletionInconsistentException,
  DeletionNotReadyException,
  IdempotencyKeyConflictException,
} from '../deletion.exceptions';
import type { AcceptedDeletion, DeletionAcceptResult } from '../deletion.types';
import { DeletionJobStatus } from '../job/deletion-job-status.enum';
import { DeletionJobsRepository } from '../job/deletion-jobs.repository';
import { toDeletionFailure } from '../to-deletion-failure';
import { DeletionSecretService } from './deletion-secret.service';
import { SelfDeletionAudit } from './self-deletion.audit';
import type { SelfDeletionRefusal } from './self-deletion.types';
import { toRefusalException } from './to-refusal-exception';

const OPERATION = 'self_deletion';

interface ConfirmInput {
  challengeId: string;
  secret: string;
  method: ConfirmationMethod;
}

interface Accepted extends AcceptedDeletion {
  kind: 'accepted';
  result: DeletionAcceptResult;
}

/** The irreversible part of a self deletion (course 3.1.6, 1.3.2). */
@Injectable()
export class SelfDeletionService {
  constructor(
    private readonly acceptance: DeletionAcceptance,
    private readonly challenges: DeletionChallengesRepository,
    private readonly jobs: DeletionJobsRepository,
    private readonly secrets: DeletionSecretService,
    private readonly audit: SelfDeletionAudit,
    private readonly deletionAudit: DeletionAudit,
    private readonly coverage: UserDataCoverageCheck,
  ) {}

  /** The job this key already created for this user; reads only, so it is safe without a session. */
  async findJobByKey(userId: string, jobId: string): Promise<AcceptedDeletion | null> {
    const job = await this.withDeletionErrors(() => this.jobs.findById(jobId));
    if (!job) {
      return null;
    }
    if (job.userId !== userId) {
      this.deletionAudit.rejected(OPERATION, 'key_conflict');
      throw new IdempotencyKeyConflictException();
    }
    this.deletionAudit.accepted(OPERATION, 'already_accepted');
    return { jobId, status: job.status };
  }

  /** The caller checked that userId is the actor and that the key is new. */
  async confirmDeletion(
    userId: string,
    jobId: string,
    body: ConfirmChallengeBody,
  ): Promise<AcceptedDeletion> {
    // Before any write: a job that no eraser set can finish must not exist.
    if (this.coverage.problems().length > 0) {
      this.deletionAudit.notReady(OPERATION);
      throw new DeletionNotReadyException();
    }
    const outcome = await this.withDeletionErrors(() =>
      this.confirmDeletionInTransaction(userId, jobId, toConfirmInput(body)),
    );
    if (outcome.kind !== 'accepted') {
      this.audit.rejected(outcome.reason);
      throw toRefusalException(outcome.kind);
    }
    // After COMMIT: a rolled back deletion must not be reported as accepted.
    this.deletionAudit.accepted(OPERATION, outcome.result);
    return { jobId: outcome.jobId, status: outcome.status };
  }

  /** Refusals are returned, so a counted try or a closed challenge commits; exceptions roll back. */
  @Transactional()
  private async confirmDeletionInTransaction(
    userId: string,
    jobId: string,
    input: ConfirmInput,
  ): Promise<Accepted | SelfDeletionRefusal> {
    const user = await this.acceptance.lockTarget(userId);
    await this.acceptance.assertKeyFree(jobId, userId);
    // The same key may have been accepted while this request waited for the locks.
    const replayed = await this.jobs.findByIdAndUserId(jobId, userId);
    if (replayed) {
      return { kind: 'accepted', jobId, status: replayed.status, result: 'already_accepted' };
    }
    const challenge = await this.challenges.findOwnWithLock(input.challengeId, userId);
    // After the locks: a request that waited for them must not use its arrival time.
    const now = new Date();
    if (!challenge) {
      return { kind: 'invalid', reason: 'not_found' };
    }
    const rejection = rejectionOf(challenge, input.method, now);
    if (rejection) {
      return rejection.kind === 'job_exists' || this.isSameCodeAlreadyConfirmed(challenge, input)
        ? this.getUserDeletionJob(userId)
        : rejection;
    }
    if (user?.status !== UserStatus.Active) {
      await this.challenges.consume(challenge.id, DeletionConsumedReason.UserInactive, now);
      return { kind: 'inactive', reason: 'user_inactive' };
    }
    if (!this.secrets.matches(input.secret, challenge.secretHash)) {
      return { kind: 'invalid', reason: await this.countWrongTry(challenge, now) };
    }
    if (await this.jobs.findByUserIdWithLock(userId)) {
      await this.challenges.consume(challenge.id, DeletionConsumedReason.JobExists, now);
      return this.getUserDeletionJob(userId);
    }

    // Confirmed first: begin() closes whatever deletion challenge is still open.
    await this.challenges.consume(challenge.id, DeletionConsumedReason.Confirmed, now);
    await this.acceptance.begin(userId, jobId, now);
    return { kind: 'accepted', jobId, status: DeletionJobStatus.Queued, result: 'accepted' };
  }

  /** The same right secret under two keys at once: the second gets the job of the first, not a 400. */
  private isSameCodeAlreadyConfirmed(
    challenge: DeletionChallenge,
    { method, secret }: ConfirmInput,
  ): boolean {
    return (
      challenge.consumedReason === DeletionConsumedReason.Confirmed &&
      challenge.method === method &&
      this.secrets.matches(secret, challenge.secretHash)
    );
  }

  private async getUserDeletionJob(userId: string): Promise<Accepted> {
    const job = await this.jobs.findByUserIdWithLock(userId);
    if (!job) {
      throw new DeletionInconsistentException();
    }
    return { kind: 'accepted', jobId: job.id, status: job.status, result: 'already_accepted' };
  }

  /**
   * Only codes count: a 43-char link secret can't be guessed in 5 tries. The 5th wrong code is
   * still a 400, and it closes the challenge in the same commit.
   */
  private async countWrongTry(
    challenge: DeletionChallenge,
    now: Date,
  ): Promise<'wrong_secret' | 'attempts_exhausted'> {
    if (challenge.method !== ConfirmationMethod.Otp) {
      return 'wrong_secret';
    }
    await this.challenges.incrementAttempts(challenge.id);
    if (challenge.attempts + 1 < MAX_ATTEMPTS) {
      return 'wrong_secret';
    }
    await this.challenges.consume(challenge.id, DeletionConsumedReason.AttemptsExhausted, now);
    return 'attempts_exhausted';
  }

  /** 503: a lost COMMIT leaves the outcome unknown; a retry with the same key is safe either way. */
  private async withDeletionErrors<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const failure = toDeletionFailure(error, (cause) =>
        this.deletionAudit.failed(OPERATION, cause),
      );
      if (failure instanceof IdempotencyKeyConflictException) {
        this.deletionAudit.rejected(OPERATION, 'key_conflict');
      } else if (failure instanceof LastRbacManagerException) {
        this.deletionAudit.rejected(OPERATION, 'last_manager');
      } else if (failure instanceof DeletionInconsistentException) {
        this.deletionAudit.inconsistent(OPERATION);
      }
      throw failure;
    }
  }
}

function toConfirmInput(body: ConfirmChallengeBody): ConfirmInput {
  if ('token' in body) {
    return { ...parseLinkToken(body.token), method: ConfirmationMethod.MagicLink };
  }
  return { challengeId: body.challengeId, secret: body.code, method: ConfirmationMethod.Otp };
}
