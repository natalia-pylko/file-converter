import { resolve } from 'node:path';

import { Injectable } from '@nestjs/common';

import type { Config } from '@/core/config/config.types';
import { ConfigService } from '@/core/config/config.service';

/** Storage of saved results; e2e replace the provider. */
@Injectable()
export class ResultStorageSettings {
  readonly driver: Config['TRANSFORM_STORAGE_DRIVER'];
  readonly dir: string;
  /** False in production: there a missing marker means a volume that is not mounted. */
  readonly createMarker: boolean;
  readonly fileRetentionDays: number;
  readonly workerEnabled: boolean;
  readonly workerIntervalMs: number;

  constructor(config: ConfigService) {
    this.driver = config.get('TRANSFORM_STORAGE_DRIVER');
    this.dir = resolve(config.get('TRANSFORM_STORAGE_DIR'));
    this.createMarker = config.get('NODE_ENV') !== 'production';
    this.fileRetentionDays = config.get('TRANSFORM_FILE_RETENTION_DAYS');
    this.workerEnabled = config.get('TRANSFORM_STORAGE_WORKER_ENABLED');
    this.workerIntervalMs = config.get('TRANSFORM_STORAGE_WORKER_INTERVAL_MS');
  }
}
