import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';

import { RouteAccessCheck } from '@/core/access/route-access.check';

@Injectable()
export class RoutesHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    private readonly routeAccess: RouteAccessCheck,
  ) {}

  // Only the count: route names stay in the startup log, not in a public body.
  check<const Key extends string>(key: Key) {
    const session = this.indicator.check(key);
    const problems = this.routeAccess.problems().length;
    return problems === 0 ? session.up() : session.down({ problems });
  }
}
