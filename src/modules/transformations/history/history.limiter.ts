import { Injectable } from '@nestjs/common';

import { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import { HistoryRateLimitedException } from './history.exceptions';
import { HistorySettings } from './history.settings';

/** Per-user limit of history pages, own and others' together; shared by all app instances. */
@Injectable()
export class HistoryLimiter {
  constructor(
    private readonly limiter: FixedWindowLimiter,
    private readonly settings: HistorySettings,
  ) {}

  /** Counts one page; over the limit → 429. Redis down → 503. */
  async hit(actorUserId: string): Promise<void> {
    const { limit, windowMs } = this.settings;
    const result = await this.limiter.hit(
      `transformations:history:${actorUserId}`,
      limit,
      windowMs,
    );
    if (!result.allowed) {
      throw new HistoryRateLimitedException(result.retryAfterSeconds);
    }
  }
}
