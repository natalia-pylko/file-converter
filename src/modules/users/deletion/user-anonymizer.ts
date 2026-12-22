import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { AccountChallenges } from '@/modules/auth/account-challenges';
import { EmailConfirmationsService } from '@/modules/auth/registration/email-confirmation/email-confirmations.service';
import { UserAccessRevoker } from '@/modules/rbac/policy/user-access.revoker';

import { EmailChangeChallengeRevoker } from '../email-change/challenge/email-change-challenge.revoker';
import { UserStatus } from '../user-status.enum';
import { UsersService } from '../users.service';
import { DeletionChallengeRevoker } from './challenge/deletion-challenge.revoker';
import { DeletionJobStatus } from './job/deletion-job-status.enum';
import { DeletionJobsRepository } from './job/deletion-jobs.repository';

@Injectable()
export class UserAnonymizer {
  constructor(
    private readonly users: UsersService,
    private readonly confirmations: EmailConfirmationsService,
    private readonly access: UserAccessRevoker,
    private readonly accountChallenges: AccountChallenges,
    private readonly emailChanges: EmailChangeChallengeRevoker,
    private readonly deletionChallenges: DeletionChallengeRevoker,
    private readonly jobs: DeletionJobsRepository,
  ) {}

  /**
   * Irreversible last write of a deletion; anything but `done` writes nothing. `leaseUntil` proves
   * the caller still owns the job. Same lock order as UserDeletionService.accept.
   */
  @Transactional()
  async finalize(
    jobId: string,
    leaseUntil: Date,
  ): Promise<'done' | 'already_done' | 'photo_present' | 'lease_lost'> {
    // Unlocked: only for the user id, which never changes; the decision is made on locked rows.
    const found = await this.jobs.findById(jobId);
    if (!found) {
      throw new Error('Deletion job not found');
    }
    const { userId } = found;
    await this.confirmations.findByUserIdWithLock(userId);
    await this.access.lockPolicy();
    const user = await this.users.findStatusByIdWithLock(userId);
    const job = await this.jobs.findByIdWithLock(jobId);
    if (!job || !user) {
      throw new Error('Deletion job without a user');
    }

    if (job.status === DeletionJobStatus.Succeeded && user.status === UserStatus.Deleted) {
      return 'already_done';
    }
    if (
      job.status !== DeletionJobStatus.Running ||
      job.leaseUntil?.getTime() !== leaseUntil.getTime()
    ) {
      return 'lease_lost';
    }
    if (user.status !== UserStatus.Deleting) {
      throw new Error('User of a running deletion job is not being deleted');
    }
    const photo = await this.users.findPhotoRefById(userId);
    // No row is "unknown", not "no photo".
    if (!photo) {
      throw new Error('Deletion job without a user');
    }
    if (photo.photoKey) {
      return 'photo_present';
    }

    await this.accountChallenges.deleteAll(userId);
    await this.emailChanges.deleteAll(userId);
    await this.deletionChallenges.deleteAll(userId);
    await this.access.removeLeftovers(userId);
    await this.users.anonymize(userId, job.tombstoneEmail);
    await this.jobs.markSucceeded(jobId, new Date());
    return 'done';
  }
}
