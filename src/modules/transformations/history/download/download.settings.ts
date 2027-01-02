import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/** Separate provider, so e2e can override the limit. */
@Injectable()
export class DownloadSettings {
  /** Window of the per-user limit, ms. */
  readonly windowMs: number;
  readonly limit: number;

  constructor(config: ConfigService) {
    this.windowMs = config.get('THROTTLE_DOWNLOAD_TTL');
    this.limit = config.get('THROTTLE_DOWNLOAD_LIMIT');
  }
}
