import { DynamicModule, Module, ModuleMetadata } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';

import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { DefaultRoleHealthIndicator } from './checks/default-role.health';
import { PolicyHealthIndicator } from './checks/policy.health';
import { RedisHealthIndicator } from './checks/redis.health';
import { RoutesHealthIndicator } from './checks/routes.health';
import { UserDataHealthIndicator } from './checks/user-data.health';

@Module({})
export class HealthModule {
  /** `imports` must export `PolicyReadiness` and `DefaultRoleReadiness`: AppModule passes the policy module, core never imports it. */
  static register(options: { imports: ModuleMetadata['imports'] }): DynamicModule {
    return {
      module: HealthModule,
      imports: [TerminusModule, ...(options.imports ?? [])],
      controllers: [HealthController],
      providers: [
        HealthService,
        RedisHealthIndicator,
        RoutesHealthIndicator,
        PolicyHealthIndicator,
        DefaultRoleHealthIndicator,
        UserDataHealthIndicator,
      ],
    };
  }
}
