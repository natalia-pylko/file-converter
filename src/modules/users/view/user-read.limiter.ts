import { Injectable } from '@nestjs/common';

import { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import type { TargetKind } from '../common/target-kind';
import { UsersSettings } from '../common/users-settings';
import { UserReadRateLimitedException } from './user-view.exceptions';

/** Per-actor read limits; own and foreign reads count apart. */
@Injectable()
export class UserReadLimiter {
  constructor(
    private readonly limiter: FixedWindowLimiter,
    private readonly settings: UsersSettings,
  ) {}

  /** Counts one read; over the limit → 429. Redis down → 503. */
  async hit(actorId: string, kind: TargetKind): Promise<void> {
    const limit = kind === 'own' ? this.settings.readOwnLimit : this.settings.readForeignLimit;
    const result = await this.limiter.hit(
      `users:read:${kind}:${actorId}`,
      limit,
      this.settings.readWindowMs,
    );
    if (!result.allowed) {
      throw new UserReadRateLimitedException(result.retryAfterSeconds);
    }
  }
}
