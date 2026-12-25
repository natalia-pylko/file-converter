import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';

import { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';

@Injectable()
export class UserDataHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    private readonly coverage: UserDataCoverageCheck,
  ) {}

  // Only the count: table names stay in the startup log, not in a public body.
  check<const Key extends string>(key: Key) {
    const session = this.indicator.check(key);
    const problems = this.coverage.tablesWithoutEraser().length;
    return problems === 0 ? session.up() : session.down({ problems });
  }
}
