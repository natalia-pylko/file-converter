import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/** A provider, not env reads: e2e switch settings with overrideProvider (env is frozen on import). */
@Injectable()
export class DeletionWorkerSettings {
  readonly enabled: boolean;
  readonly intervalMs: number;
  readonly leaseMs: number;

  constructor(config: ConfigService) {
    this.enabled = config.get('DELETION_WORKER_ENABLED');
    this.intervalMs = config.get('DELETION_WORKER_INTERVAL_MS');
    this.leaseMs = config.get('DELETION_WORKER_LEASE_SECONDS') * 1000;
  }
}
