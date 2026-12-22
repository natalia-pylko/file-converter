import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';

import { DefaultRoleReadiness } from './default-role-readiness';

@Injectable()
export class DefaultRoleHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    private readonly defaultRole: DefaultRoleReadiness,
  ) {}

  async check<const Key extends string>(key: Key) {
    const session = this.indicator.check(key);
    return (await this.defaultRole.checkReady()) ? session.up() : session.down();
  }
}
