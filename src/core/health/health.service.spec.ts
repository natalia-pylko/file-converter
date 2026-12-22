import { Test, TestingModule } from '@nestjs/testing';
import {
  HealthCheckService,
  HealthIndicatorFunction,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';

import { HealthService } from './health.service';
import { DefaultRoleHealthIndicator } from './checks/default-role.health';
import { PolicyHealthIndicator } from './checks/policy.health';
import { RedisHealthIndicator } from './checks/redis.health';
import { RoutesHealthIndicator } from './checks/routes.health';
import { UserDataHealthIndicator } from './checks/user-data.health';

describe('HealthService', () => {
  let service: HealthService;

  const healthCheckService = { check: jest.fn() };
  const db = { pingCheck: jest.fn() };
  const redis = { pingCheck: jest.fn() };
  const routes = { check: jest.fn() };
  const policy = { check: jest.fn() };
  const defaultRole = { check: jest.fn() };
  const userData = { check: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HealthService,
        { provide: HealthCheckService, useValue: healthCheckService },
        { provide: TypeOrmHealthIndicator, useValue: db },
        { provide: RedisHealthIndicator, useValue: redis },
        { provide: RoutesHealthIndicator, useValue: routes },
        { provide: PolicyHealthIndicator, useValue: policy },
        { provide: DefaultRoleHealthIndicator, useValue: defaultRole },
        { provide: UserDataHealthIndicator, useValue: userData },
      ],
    }).compile();

    service = module.get(HealthService);
  });

  it('checkHealth pings the database and Redis, checks the routes, the policy and user data, returns the result', async () => {
    const result = { status: 'ok', info: {}, error: {}, details: {} };
    healthCheckService.check.mockResolvedValue(result);
    db.pingCheck.mockResolvedValue({ database: { status: 'up' } });

    await expect(service.checkHealth({ dependencies: true })).resolves.toBe(result);

    const [indicators] = healthCheckService.check.mock.calls[0] as [HealthIndicatorFunction[]];
    expect(indicators).toHaveLength(6);
    for (const indicator of indicators) {
      await indicator();
    }
    expect(db.pingCheck).toHaveBeenCalledWith('database');
    expect(redis.pingCheck).toHaveBeenCalledWith('redis');
    expect(routes.check).toHaveBeenCalledWith('routes');
    expect(policy.check).toHaveBeenCalledWith('rbac');
    expect(defaultRole.check).toHaveBeenCalledWith('defaultRole');
    expect(userData.check).toHaveBeenCalledWith('userData');
  });

  it('without dependencies checks only the routes, the policy and user data: no DB or Redis ping', async () => {
    healthCheckService.check.mockResolvedValue({ status: 'ok', info: {}, error: {}, details: {} });

    await service.checkHealth({ dependencies: false });

    const [indicators] = healthCheckService.check.mock.calls[0] as [HealthIndicatorFunction[]];
    expect(indicators).toHaveLength(4);
    for (const indicator of indicators) {
      await indicator();
    }
    expect(routes.check).toHaveBeenCalledWith('routes');
    expect(policy.check).toHaveBeenCalledWith('rbac');
    expect(defaultRole.check).toHaveBeenCalledWith('defaultRole');
    expect(userData.check).toHaveBeenCalledWith('userData');
    expect(db.pingCheck).not.toHaveBeenCalled();
    expect(redis.pingCheck).not.toHaveBeenCalled();
  });
});
