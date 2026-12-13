import { Injectable } from '@nestjs/common';
import {
  HealthCheckResult,
  HealthCheckService,
  HealthIndicatorFunction,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';

import { RedisHealthIndicator } from './redis.health';
import { RoutesHealthIndicator } from './routes.health';

@Injectable()
export class HealthService {
  constructor(
    private readonly healthCheckService: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    private readonly routes: RoutesHealthIndicator,
  ) {}

  /**
   * Route declarations always; DB `SELECT 1` and Redis `PING` only with `dependencies`.
   * 200 if all up, 503 with `<name>: down` otherwise.
   */
  checkHealth({ dependencies }: { dependencies: boolean }): Promise<HealthCheckResult> {
    const external: HealthIndicatorFunction[] = dependencies
      ? [() => this.db.pingCheck('database'), () => this.redis.pingCheck('redis')]
      : [];
    return this.healthCheckService.check([...external, () => this.routes.check('routes')]);
  }
}
