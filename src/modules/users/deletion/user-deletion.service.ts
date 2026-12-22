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
  DeletionNotFoundException,
  DeletionNotReadyException,
  DeletionUnavailableException,
  IdempotencyKeyConflictException,
} from './deletion.exceptions';
import type { AcceptedDeletion, DeletionAcceptResult, DeletionStatusView } from './deletion.types';
import { generateTombstoneEmail } from './generate-tombstone-email';
import { DeletionJobStatus } from './job/deletion-job-status.enum';
import { DeletionJob, DELETION_JOBS_PRIMARY_KEY } from './job/deletion-job.entity';
import { DeletionJobsRepository } from './job/deletion-jobs.repository';

type AcceptOutcome = AcceptedDeletion & { result: DeletionAcceptResult };

// Field by field: attempts, error codes, tombstone and lease never leave the service.
const toStatusView = (job: DeletionJob): DeletionStatusView => ({
  jobId: job.id,
  status: job.status,
  createdAt: job.createdAt,
  updatedAt: job.updatedAt,
  finishedAt: job.finishedAt,
});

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
      }
      // 503: a lost COMMIT leaves the outcome unknown; a retry with the same key is safe either way.
      throw this.toSafeFailure(failure, (cause) => this.audit.failed(cause));
    }
    // After COMMIT: a rolled back deletion must not be reported as accepted.
    this.audit.accepted(outcome.result);
    return { jobId: outcome.jobId, status: outcome.status };
  }

  /** The receipt opens this user's job only; every miss looks the same. */
  statusByReceipt(targetUserId: string, receipt: string): Promise<DeletionStatusView> {
    return this.readSafely(() => this.findByReceipt(targetUserId, receipt));
  }

  statusByUser(targetUserId: string): Promise<DeletionStatusView> {
    return this.readSafely(() => this.findByUser(targetUserId));
  }

  private async findByReceipt(targetUserId: string, receipt: string): Promise<DeletionStatusView> {
    const job = isUUID(targetUserId)
      ? await this.jobs.findByIdAndUserId(receipt, targetUserId)
      : null;
    if (!job) {
      throw new DeletionNotFoundException();
    }
    return toStatusView(job);
  }

  private async findByUser(targetUserId: string): Promise<DeletionStatusView> {
    if (!isUUID(targetUserId)) {
      throw new DeletionNotFoundException();
    }
    // The user first: the job commits together with `deleting`, so a parallel DELETE is no false 503.
    const user = await this.users.findStatusById(targetUserId);
    const job = await this.jobs.findByUserId(targetUserId);
    if (job) {
      return toStatusView(job);
    }
    if (user?.status === UserStatus.Deleting || user?.status === UserStatus.Deleted) {
      this.audit.inconsistent();
      throw new DeletionInconsistentException();
    }
    throw new DeletionNotFoundException();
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

  private async readSafely<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      throw this.toSafeFailure(error, (cause) => this.audit.statusFailed(cause));
    }
  }

  // A raw error must not reach the global filter: Nest prints it with the SQL parameters.
  private toSafeFailure(error: unknown, report: (error: unknown) => void): HttpException {
    if (error instanceof HttpException) {
      return error;
    }
    report(error);
    return new DeletionUnavailableException(error);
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
