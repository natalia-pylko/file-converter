import { Test, TestingModule } from '@nestjs/testing';
import {
  HealthCheckService,
  HealthIndicatorFunction,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';

import { HealthService } from './health.service';
import { RedisHealthIndicator } from './redis.health';
import { RoutesHealthIndicator } from './routes.health';

describe('HealthService', () => {
  let service: HealthService;

  const healthCheckService = { check: jest.fn() };
  const db = { pingCheck: jest.fn() };
  const redis = { pingCheck: jest.fn() };
  const routes = { check: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HealthService,
        { provide: HealthCheckService, useValue: healthCheckService },
        { provide: TypeOrmHealthIndicator, useValue: db },
        { provide: RedisHealthIndicator, useValue: redis },
        { provide: RoutesHealthIndicator, useValue: routes },
      ],
    }).compile();

    service = module.get(HealthService);
  });

  it('checkHealth pings the database and Redis, checks the routes and returns the result', async () => {
    const result = { status: 'ok', info: {}, error: {}, details: {} };
    healthCheckService.check.mockResolvedValue(result);
    db.pingCheck.mockResolvedValue({ database: { status: 'up' } });

    await expect(service.checkHealth({ dependencies: true })).resolves.toBe(result);

    const [indicators] = healthCheckService.check.mock.calls[0] as [HealthIndicatorFunction[]];
    expect(indicators).toHaveLength(3);
    for (const indicator of indicators) {
      await indicator();
    }
    expect(db.pingCheck).toHaveBeenCalledWith('database');
    expect(redis.pingCheck).toHaveBeenCalledWith('redis');
    expect(routes.check).toHaveBeenCalledWith('routes');
  });

  it('without dependencies checks only the routes: no DB or Redis ping', async () => {
    healthCheckService.check.mockResolvedValue({ status: 'ok', info: {}, error: {}, details: {} });

    await service.checkHealth({ dependencies: false });

    const [indicators] = healthCheckService.check.mock.calls[0] as [HealthIndicatorFunction[]];
    expect(indicators).toHaveLength(1);
    await indicators[0]();
    expect(routes.check).toHaveBeenCalledWith('routes');
    expect(db.pingCheck).not.toHaveBeenCalled();
    expect(redis.pingCheck).not.toHaveBeenCalled();
  });
});
