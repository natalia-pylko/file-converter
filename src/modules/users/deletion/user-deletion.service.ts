import { HttpException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { Transactional } from 'typeorm-transactional';

import { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';

import { UserStatus } from '../user-status.enum';
import { UserNotFoundException } from '../users.exceptions';
import { UsersService } from '../users.service';
import { DeletionAcceptance } from './deletion-acceptance';
import { DeletionAudit } from './deletion.audit';
import {
  DeletionInconsistentException,
  DeletionNotFoundException,
  DeletionNotReadyException,
  IdempotencyKeyConflictException,
} from './deletion.exceptions';
import type { AcceptedDeletion, DeletionAcceptResult, DeletionStatusView } from './deletion.types';
import { DeletionJobStatus } from './job/deletion-job-status.enum';
import { DeletionJob } from './job/deletion-job.entity';
import { DeletionJobsRepository } from './job/deletion-jobs.repository';
import { toDeletionFailure } from './to-deletion-failure';

const OPERATION = 'admin_deletion';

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
    private readonly acceptance: DeletionAcceptance,
    private readonly jobs: DeletionJobsRepository,
    private readonly audit: DeletionAudit,
    private readonly coverage: UserDataCoverageCheck,
  ) {}

  /** Course 3.1.6 DELETE after the access checks; `jobId` is the client's idempotency key. */
  async acceptByAdmin(targetUserId: string, jobId: string): Promise<AcceptedDeletion> {
    // Before any write: a job that no eraser set can finish must not exist (course §1.4).
    if (this.coverage.problems().length > 0) {
      this.audit.notReady(OPERATION);
      throw new DeletionNotReadyException();
    }
    let outcome: AcceptOutcome;
    try {
      outcome = await this.accept(targetUserId, jobId);
    } catch (error) {
      // 503: a lost COMMIT leaves the outcome unknown; a retry with the same key is safe either way.
      const failure = toDeletionFailure(error, (cause) => this.audit.failed(OPERATION, cause));
      this.logRejection(failure);
      throw failure;
    }
    // After COMMIT: a rolled back deletion must not be reported as accepted.
    this.audit.accepted(OPERATION, outcome.result);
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
      this.audit.inconsistent(OPERATION);
      throw new DeletionInconsistentException();
    }
    throw new DeletionNotFoundException();
  }

  @Transactional()
  private async accept(targetUserId: string, jobId: string): Promise<AcceptOutcome> {
    await this.acceptance.assertKeyFree(jobId, targetUserId);
    const user = await this.acceptance.lockTarget(targetUserId);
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

    await this.acceptance.begin(targetUserId, jobId, new Date());
    return { jobId, status: DeletionJobStatus.Queued, result: 'accepted' };
  }

  private async readSafely<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      throw toDeletionFailure(error, (cause) => this.audit.statusFailed(cause));
    }
  }

  private logRejection(error: HttpException): void {
    if (error instanceof IdempotencyKeyConflictException) {
      this.audit.rejected(OPERATION, 'key_conflict');
    } else if (error instanceof UserNotFoundException) {
      this.audit.rejected(OPERATION, 'not_found');
    } else if (error instanceof LastRbacManagerException) {
      this.audit.rejected(OPERATION, 'last_manager');
    } else if (error instanceof DeletionInconsistentException) {
      this.audit.inconsistent(OPERATION);
    }
  }
}
