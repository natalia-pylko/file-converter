import { Test, TestingModule } from '@nestjs/testing';
import { HealthCheckService } from '@nestjs/terminus';

import { HealthService } from './health.service';

describe('HealthService', () => {
  let service: HealthService;

  const healthCheckService = { check: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [HealthService, { provide: HealthCheckService, useValue: healthCheckService }],
    }).compile();

    service = module.get(HealthService);
  });

  it('getEmptyResponse returns status ok without details', () => {
    expect(service.getEmptyResponse()).toEqual({ status: 'ok', details: {} });
  });

  it('checkHealth delegates to HealthCheckService', async () => {
    const result = { status: 'ok', info: {}, error: {}, details: {} };
    healthCheckService.check.mockResolvedValue(result);

    await expect(service.checkHealth()).resolves.toBe(result);
    expect(healthCheckService.check).toHaveBeenCalledWith([]);
  });
});
