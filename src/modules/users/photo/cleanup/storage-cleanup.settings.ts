import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/** A provider, not env reads: e2e switch settings with overrideProvider (env is frozen on import). */
@Injectable()
export class StorageCleanupSettings {
  readonly enabled: boolean;
  readonly intervalMs: number;
  readonly orphanScanIntervalMs: number;

  constructor(config: ConfigService) {
    this.enabled = config.get('STORAGE_CLEANUP_ENABLED');
    this.intervalMs = config.get('STORAGE_CLEANUP_INTERVAL_MS');
    this.orphanScanIntervalMs = config.get('STORAGE_ORPHAN_SCAN_INTERVAL_MS');
  }
}
