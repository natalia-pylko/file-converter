import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import type { Config } from '@/core/config/config.types';

/** A provider, not env reads: e2e switch settings with overrideProvider (env is frozen on import). */
@Injectable()
export class UsersSettings {
  /** Origin of `photoUrl`; no trailing slash. */
  readonly publicApiBaseUrl: string;
  readonly photoStorageDriver: Config['USERS_PHOTO_STORAGE_DRIVER'];
  readonly photoDir: string;
  readonly nodeEnv: Config['NODE_ENV'];
  /** Window of the per-user read limits, ms. */
  readonly readWindowMs: number;
  readonly readOwnLimit: number;
  readonly readForeignLimit: number;
  /** Window of the per-user change limit (PATCH and photo), ms. */
  readonly updateWindowMs: number;
  readonly updateLimit: number;

  constructor(config: ConfigService) {
    this.publicApiBaseUrl = config.get('PUBLIC_API_BASE_URL');
    this.photoStorageDriver = config.get('USERS_PHOTO_STORAGE_DRIVER');
    this.photoDir = config.get('USERS_PHOTO_DIR');
    this.nodeEnv = config.get('NODE_ENV');
    this.readWindowMs = config.get('THROTTLE_USER_READ_TTL');
    this.readOwnLimit = config.get('THROTTLE_USER_READ_OWN_LIMIT');
    this.readForeignLimit = config.get('THROTTLE_USER_READ_FOREIGN_LIMIT');
    this.updateWindowMs = config.get('THROTTLE_USER_UPDATE_TTL');
    this.updateLimit = config.get('THROTTLE_USER_UPDATE_LIMIT');
  }
}
