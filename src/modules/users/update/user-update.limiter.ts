import { Injectable } from '@nestjs/common';

import { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import { UsersSettings } from '../common/users-settings';
import { UserUpdateRateLimitedException } from './user-update.exceptions';

/** Course 3.1.5: one per-actor budget for every change of a profile, own or someone else's. */
@Injectable()
export class UserUpdateLimiter {
  constructor(
    private readonly limiter: FixedWindowLimiter,
    private readonly settings: UsersSettings,
  ) {}

  /** Counts one change; over the limit → 429. Redis down → 503. */
  async hit(actorId: string): Promise<void> {
    const result = await this.limiter.hit(
      `users:update:${actorId}`,
      this.settings.updateLimit,
      this.settings.updateWindowMs,
    );
    if (!result.allowed) {
      throw new UserUpdateRateLimitedException(result.retryAfterSeconds);
    }
  }
}
