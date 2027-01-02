import { Injectable } from '@nestjs/common';
import {
  HealthCheckResult,
  HealthCheckService,
  HealthIndicatorFunction,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';

import { DefaultRoleHealthIndicator } from './checks/default-role.health';
import { PolicyHealthIndicator } from './checks/policy.health';
import { RedisHealthIndicator } from './checks/redis.health';
import { RoutesHealthIndicator } from './checks/routes.health';
import { UserDataHealthIndicator } from './checks/user-data.health';

@Injectable()
export class HealthService {
  constructor(
    private readonly healthCheckService: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    private readonly routes: RoutesHealthIndicator,
    private readonly policy: PolicyHealthIndicator,
    private readonly defaultRole: DefaultRoleHealthIndicator,
    private readonly userData: UserDataHealthIndicator,
  ) {}

  /**
   * Route declarations, the loaded policy, the default role and user data coverage always; DB `SELECT 1` and Redis `PING` only with `dependencies`.
   * 200 if all up, 503 with `<name>: down` otherwise.
   */
  checkHealth({ dependencies }: { dependencies: boolean }): Promise<HealthCheckResult> {
    const external: HealthIndicatorFunction[] = dependencies
      ? [() => this.db.pingCheck('database'), () => this.redis.pingCheck('redis')]
      : [];
    return this.healthCheckService.check([
      ...external,
      () => this.routes.check('routes'),
      () => this.policy.check('rbac'),
      () => this.defaultRole.check('defaultRole'),
      () => this.userData.check('userData'),
    ]);
  }
}
