import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/** Separate provider, so e2e can override the limit and the retention. */
@Injectable()
export class HistorySettings {
  /** Window of the per-user limit, ms. */
  readonly windowMs: number;
  readonly limit: number;
  readonly retentionDays: number;
  readonly retentionEnabled: boolean;
  readonly retentionIntervalMs: number;

  constructor(config: ConfigService) {
    this.windowMs = config.get('THROTTLE_HISTORY_TTL');
    this.limit = config.get('THROTTLE_HISTORY_LIMIT');
    this.retentionDays = config.get('TRANSFORM_HISTORY_RETENTION_DAYS');
    this.retentionEnabled = config.get('TRANSFORM_RETENTION_ENABLED');
    this.retentionIntervalMs = config.get('TRANSFORM_RETENTION_INTERVAL_MS');
  }
}
