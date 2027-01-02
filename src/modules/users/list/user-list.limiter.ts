import { Injectable } from '@nestjs/common';

import { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import { UserListRateLimitedException } from './user-list.exceptions';
import { UserListSettings } from './user-list.settings';

/** Per-administrator limit, shared by all app instances; the per-IP one is ThrottlerName.UserList. */
@Injectable()
export class UserListLimiter {
  constructor(
    private readonly limiter: FixedWindowLimiter,
    private readonly settings: UserListSettings,
  ) {}

  /** Counts one page; over the limit → 429. Redis down → 503. */
  async hit(actorId: string): Promise<void> {
    const { limit, windowMs } = this.settings;
    const result = await this.limiter.hit(`users:list:${actorId}`, limit, windowMs);
    if (!result.allowed) {
      throw new UserListRateLimitedException(result.retryAfterSeconds);
    }
  }
}
