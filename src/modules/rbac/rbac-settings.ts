import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/** A provider, not env reads: e2e switch settings with overrideProvider (env is frozen on import). */
@Injectable()
export class RbacSettings {
  /** Existing active user who gets `admin` at startup while nobody active holds rbac@manage. */
  readonly bootstrapAdminUserId?: string;

  constructor(config: ConfigService) {
    this.bootstrapAdminUserId = config.get('RBAC_BOOTSTRAP_ADMIN_USER_ID');
  }
}
