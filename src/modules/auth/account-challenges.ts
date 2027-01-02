import { Injectable } from '@nestjs/common';

import { LoginChallengeConsumedReason } from './login/confirmation/challenge/login-challenge-consumed-reason.enum';
import { LoginChallengesRepository } from './login/confirmation/challenge/login-challenges.repository';
import { EmailConfirmationsService } from './registration/email-confirmation/email-confirmations.service';

/** For user deletion: the login and registration attempts, in the caller's transaction. */
@Injectable()
export class AccountChallenges {
  constructor(
    private readonly loginChallenges: LoginChallengesRepository,
    private readonly confirmations: EmailConfirmationsService,
  ) {}

  /** No emailed code or link works after this. */
  async revokeAll(userId: string, now: Date): Promise<void> {
    await this.loginChallenges.consumeOpenByUserId(
      userId,
      LoginChallengeConsumedReason.UserInactive,
      now,
    );
    await this.confirmations.markUsedByUserId(userId, now);
  }

  /** For anonymization: the rows themselves go. */
  async deleteAll(userId: string): Promise<void> {
    await this.loginChallenges.deleteByUserId(userId);
    await this.confirmations.deleteByUserId(userId);
  }
}
