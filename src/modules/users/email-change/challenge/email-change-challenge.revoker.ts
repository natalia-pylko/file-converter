import { Injectable } from '@nestjs/common';

import { EmailChangeConsumedReason } from './email-change-consumed-reason.enum';
import { EmailChangeChallengesRepository } from './email-change-challenges.repository';

/** For PATCH: closes a user's open email change in the caller's transaction (course 1.3.1 steps 11–12). */
@Injectable()
export class EmailChangeChallengeRevoker {
  constructor(private readonly challenges: EmailChangeChallengesRepository) {}

  /** An admin set the email directly: an old letter must not change it again. */
  async revokeForAdminOverride(userId: string): Promise<void> {
    await this.challenges.consumeOpenByUserId(
      userId,
      EmailChangeConsumedReason.AdminOverride,
      new Date(),
    );
  }

  /** For anonymization: the rows hold the new address, so they go. */
  async deleteAll(userId: string): Promise<void> {
    await this.challenges.deleteByUserId(userId);
  }

  async revokeForInactiveUser(userId: string): Promise<void> {
    await this.challenges.consumeOpenByUserId(
      userId,
      EmailChangeConsumedReason.UserInactive,
      new Date(),
    );
  }
}
