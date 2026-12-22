import { Injectable } from '@nestjs/common';

import { DeletionChallengesRepository } from './deletion-challenges.repository';
import { DeletionConsumedReason } from './deletion-consumed-reason.enum';

/** For other flows: closes or removes a user's deletion challenge in the caller's transaction. */
@Injectable()
export class DeletionChallengeRevoker {
  constructor(private readonly challenges: DeletionChallengesRepository) {}

  revokeForInactiveUser(userId: string): Promise<void> {
    return this.revoke(userId, DeletionConsumedReason.UserInactive);
  }

  /** The code is in the old mailbox: it must not delete the account any more. */
  revokeForEmailChange(userId: string): Promise<void> {
    return this.revoke(userId, DeletionConsumedReason.EmailChanged);
  }

  revokeForExistingJob(userId: string): Promise<void> {
    return this.revoke(userId, DeletionConsumedReason.JobExists);
  }

  /** For anonymization: the rows themselves go. */
  async deleteAll(userId: string): Promise<void> {
    await this.challenges.deleteByUserId(userId);
  }

  private async revoke(userId: string, reason: DeletionConsumedReason): Promise<void> {
    await this.challenges.consumeOpenByUserId(userId, reason, new Date());
  }
}
