import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/** A provider, not env reads: e2e switch settings with overrideProvider (env is frozen on import). */
@Injectable()
export class ChallengeRetentionSettings {
  readonly days: number;
  readonly enabled: boolean;
  readonly intervalMs: number;

  constructor(config: ConfigService) {
    this.days = config.get('CHALLENGE_RETENTION_DAYS');
    this.enabled = config.get('CHALLENGE_RETENTION_ENABLED');
    this.intervalMs = config.get('CHALLENGE_RETENTION_INTERVAL_MS');
  }
}
