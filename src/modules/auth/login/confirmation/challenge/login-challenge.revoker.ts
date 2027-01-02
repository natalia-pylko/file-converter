import { Injectable } from '@nestjs/common';

import { LoginChallengeConsumedReason } from './login-challenge-consumed-reason.enum';
import { LoginChallengesRepository } from './login-challenges.repository';

/** For other modules: ends a user's open login attempt without touching `login_challenges` directly. */
@Injectable()
export class LoginChallengeRevoker {
  constructor(private readonly challenges: LoginChallengesRepository) {}

  /** Runs in the caller's transaction (typeorm-transactional shares it through the request context). */
  async revokeForInactiveUser(userId: string): Promise<void> {
    await this.challenges.consumeOpenByUserId(
      userId,
      LoginChallengeConsumedReason.UserInactive,
      new Date(),
    );
  }

  /** The address changed: a code already sent to the old one must not finish a login. */
  async revokeForEmailChange(userId: string): Promise<void> {
    await this.challenges.consumeOpenByUserId(
      userId,
      LoginChallengeConsumedReason.EmailChanged,
      new Date(),
    );
  }
}
