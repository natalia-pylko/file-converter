import { HttpException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { Transactional } from 'typeorm-transactional';

import { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import { isUniqueViolation } from '@/core/database/postgres-errors';

import { AccountChallenges } from '@/modules/auth/account-challenges';
import { EmailConfirmationsService } from '@/modules/auth/registration/email-confirmation/email-confirmations.service';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';
import { UserAccessRevoker } from '@/modules/rbac/policy/user-access.revoker';

import { EmailChangeChallengeRevoker } from '../email-change/challenge/email-change-challenge.revoker';
import { UserStatus } from '../user-status.enum';
import { UserNotFoundException } from '../users.exceptions';
import { UsersService } from '../users.service';
import { DeletionAudit } from './deletion.audit';
import {
  DeletionInconsistentException,
  DeletionNotReadyException,
  DeletionUnavailableException,
  IdempotencyKeyConflictException,
} from './deletion.exceptions';
import type { AcceptedDeletion, DeletionAcceptResult } from './deletion.types';
import { generateTombstoneEmail } from './generate-tombstone-email';
import { DeletionJobStatus } from './job/deletion-job-status.enum';
import { DELETION_JOBS_PRIMARY_KEY } from './job/deletion-job.entity';
import { DeletionJobsRepository } from './job/deletion-jobs.repository';

type AcceptOutcome = AcceptedDeletion & { result: DeletionAcceptResult };

@Injectable()
export class UserDeletionService {
  constructor(
    private readonly users: UsersService,
    private readonly confirmations: EmailConfirmationsService,
    private readonly access: UserAccessRevoker,
    private readonly accountChallenges: AccountChallenges,
    private readonly emailChanges: EmailChangeChallengeRevoker,
    private readonly jobs: DeletionJobsRepository,
    private readonly audit: DeletionAudit,
    private readonly coverage: UserDataCoverageCheck,
  ) {}

  /** Course 3.1.6 DELETE after the access checks; `jobId` is the client's idempotency key. */
  async acceptByAdmin(targetUserId: string, jobId: string): Promise<AcceptedDeletion> {
    // Before any write: a job that no eraser set can finish must not exist (course §1.4).
    if (this.coverage.problems().length > 0) {
      this.audit.notReady();
      throw new DeletionNotReadyException();
    }
    let outcome: AcceptOutcome;
    try {
      outcome = await this.accept(targetUserId, jobId);
    } catch (error) {
      // Two targets with one key can both pass the pre-check; the primary key decides.
      const failure: unknown = isUniqueViolation(error, DELETION_JOBS_PRIMARY_KEY)
        ? new IdempotencyKeyConflictException()
        : error;
      if (failure instanceof HttpException) {
        this.logFailure(failure);
        throw failure;
      }
      // 503: a lost COMMIT leaves the outcome unknown; a retry with the same key is safe either way.
      this.audit.failed(failure);
      throw new DeletionUnavailableException(failure);
    }
    // After COMMIT: a rolled back deletion must not be reported as accepted.
    this.audit.accepted(outcome.result);
    return { jobId: outcome.jobId, status: outcome.status };
  }

  /**
   * Lock order: registration attempt → policy → user → other attempts → job. The attempt goes first
   * because a registration confirm holds it while waiting for the policy.
   */
  @Transactional()
  private async accept(targetUserId: string, jobId: string): Promise<AcceptOutcome> {
    // A non-UUID is no user, and Postgres refuses to compare it with a uuid column.
    const isId = isUUID(targetUserId);
    if (isId) {
      await this.confirmations.findByUserIdWithLock(targetUserId);
    }
    const keyOwner = await this.jobs.findById(jobId);
    if (keyOwner && keyOwner.userId !== targetUserId) {
      throw new IdempotencyKeyConflictException();
    }
    await this.access.lockPolicy();
    const user = isId ? await this.users.findStatusByIdWithLock(targetUserId) : null;
    if (!user) {
      throw new UserNotFoundException();
    }

    const job = await this.jobs.findByUserIdWithLock(targetUserId);
    if (job?.status === DeletionJobStatus.Failed) {
      await this.jobs.requeueFailed(job.id, new Date());
      return { jobId: job.id, status: DeletionJobStatus.Queued, result: 'requeued' };
    }
    if (job) {
      return { jobId: job.id, status: job.status, result: 'already_accepted' };
    }
    if (user.status === UserStatus.Deleting || user.status === UserStatus.Deleted) {
      throw new DeletionInconsistentException();
    }

    const now = new Date();
    // Roles before the status: the last-manager check must still see the target as active.
    await this.access.revokeAll(targetUserId);
    await this.users.markDeleting(targetUserId);
    await this.accountChallenges.revokeAll(targetUserId, now);
    await this.emailChanges.revokeForInactiveUser(targetUserId);
    await this.jobs.create(jobId, targetUserId, generateTombstoneEmail(), now);
    return { jobId, status: DeletionJobStatus.Queued, result: 'accepted' };
  }

  private logFailure(error: unknown): void {
    if (error instanceof IdempotencyKeyConflictException) {
      this.audit.rejected('key_conflict');
    } else if (error instanceof UserNotFoundException) {
      this.audit.rejected('not_found');
    } else if (error instanceof LastRbacManagerException) {
      this.audit.rejected('last_manager');
    } else if (error instanceof DeletionInconsistentException) {
      this.audit.inconsistent();
    }
  }
}
