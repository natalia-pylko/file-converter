import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';

import { PolicyReadiness } from './policy-readiness';

@Injectable()
export class PolicyHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    private readonly policy: PolicyReadiness,
  ) {}

  // Only up/down: the reason stays in the reload log, not in a public body.
  async check<const Key extends string>(key: Key) {
    const session = this.indicator.check(key);
    return (await this.policy.checkReady()) ? session.up() : session.down();
  }
}
