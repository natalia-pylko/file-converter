import { Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { Propagation, Transactional } from 'typeorm-transactional';

import { AccountChallenges } from '@/modules/auth/account-challenges';
import { EmailConfirmationsService } from '@/modules/auth/registration/email-confirmation/email-confirmations.service';
import { UserAccessRevoker } from '@/modules/rbac/policy/user-access.revoker';

import { EmailChangeChallengeRevoker } from '../email-change/challenge/email-change-challenge.revoker';
import { UsersService } from '../users.service';
import { DeletionChallengeRevoker } from './challenge/deletion-challenge.revoker';
import { IdempotencyKeyConflictException } from './deletion.exceptions';
import { generateTombstoneEmail } from './generate-tombstone-email';
import { DeletionJobsRepository } from './job/deletion-jobs.repository';

type LockedUser = Awaited<ReturnType<UsersService['findStatusByIdWithLock']>>;

/** The writes shared by an admin's DELETE and a self confirm, always in the caller's transaction. */
@Injectable()
export class DeletionAcceptance {
  constructor(
    private readonly users: UsersService,
    private readonly confirmations: EmailConfirmationsService,
    private readonly access: UserAccessRevoker,
    private readonly accountChallenges: AccountChallenges,
    private readonly emailChanges: EmailChangeChallengeRevoker,
    private readonly deletionChallenges: DeletionChallengeRevoker,
    private readonly jobs: DeletionJobsRepository,
  ) {}

  /** Early answer only: two targets with one key can both pass, the primary key decides. */
  @Transactional({ propagation: Propagation.MANDATORY })
  async assertKeyFree(jobId: string, userId: string): Promise<void> {
    const owner = await this.jobs.findById(jobId);
    if (owner && owner.userId !== userId) {
      throw new IdempotencyKeyConflictException();
    }
  }

  /**
   * Lock order: registration attempt → policy → user → other attempts → job. The attempt goes first
   * because a registration confirm holds it while waiting for the policy.
   */
  @Transactional({ propagation: Propagation.MANDATORY })
  async lockTarget(userId: string): Promise<LockedUser> {
    // A non-UUID is no user, and Postgres refuses to compare it with a uuid column.
    if (!isUUID(userId)) {
      return null;
    }
    await this.confirmations.findByUserIdWithLock(userId);
    await this.access.lockPolicy();
    return this.users.findStatusByIdWithLock(userId);
  }

  /** Call after lockTarget, for a user without a job. Throws for the last RBAC manager: roll back. */
  @Transactional({ propagation: Propagation.MANDATORY })
  async startDeletion(userId: string, jobId: string, now: Date): Promise<void> {
    // Roles before the status: the last-manager check must still see the target as active.
    await this.access.revokeAllRoles(userId);
    await this.users.markDeleting(userId);
    await this.accountChallenges.revokeAll(userId, now);
    await this.emailChanges.revokeForInactiveUser(userId);
    await this.deletionChallenges.revokeForExistingJob(userId);
    await this.jobs.create(jobId, userId, generateTombstoneEmail(), now);
  }
}
