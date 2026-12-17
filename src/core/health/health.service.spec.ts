import { Test, TestingModule } from '@nestjs/testing';
import {
  HealthCheckService,
  HealthIndicatorFunction,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';

import { HealthService } from './health.service';
import { RedisHealthIndicator } from './redis.health';

describe('HealthService', () => {
  let service: HealthService;

  const healthCheckService = { check: jest.fn() };
  const db = { pingCheck: jest.fn() };
  const redis = { pingCheck: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HealthService,
        { provide: HealthCheckService, useValue: healthCheckService },
        { provide: TypeOrmHealthIndicator, useValue: db },
        { provide: RedisHealthIndicator, useValue: redis },
      ],
    }).compile();

    service = module.get(HealthService);
  });

  it('getEmptyResponse returns status ok without details', () => {
    expect(service.getEmptyResponse()).toEqual({ status: 'ok', details: {} });
  });

  it('checkHealth pings the database and Redis and returns the result', async () => {
    const result = { status: 'ok', info: {}, error: {}, details: {} };
    healthCheckService.check.mockResolvedValue(result);
    db.pingCheck.mockResolvedValue({ database: { status: 'up' } });

    await expect(service.checkHealth()).resolves.toBe(result);

    const [indicators] = healthCheckService.check.mock.calls[0] as [HealthIndicatorFunction[]];
    expect(indicators).toHaveLength(2);
    for (const indicator of indicators) {
      await indicator();
    }
    expect(db.pingCheck).toHaveBeenCalledWith('database');
    expect(redis.pingCheck).toHaveBeenCalledWith('redis');
  });
});
