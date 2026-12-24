import { Injectable } from '@nestjs/common';

import { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';

import { DownloadRateLimitedException } from './download.exceptions';
import { DownloadSettings } from './download.settings';

/** Per-user limit of downloads, own and others' together; shared by all app instances. */
@Injectable()
export class DownloadLimiter {
  constructor(
    private readonly limiter: FixedWindowLimiter,
    private readonly settings: DownloadSettings,
  ) {}

  /** Counts one download; over the limit → 429. Redis down → 503. */
  async hit(actorUserId: string): Promise<void> {
    const { limit, windowMs } = this.settings;
    const result = await this.limiter.hit(
      `transformations:download:${actorUserId}`,
      limit,
      windowMs,
    );
    if (!result.allowed) {
      throw new DownloadRateLimitedException(result.retryAfterSeconds);
    }
  }
}
