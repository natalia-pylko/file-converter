import { Test, TestingModule } from '@nestjs/testing';
import { HealthCheckResult } from '@nestjs/terminus';

import { ConfigService } from '@/core/config/config.service';

import { HealthController } from './health.controller';
import { HealthService } from './health.service';

describe('HealthController', () => {
  let controller: HealthController;

  const emptyResult: HealthCheckResult = { status: 'ok', details: {} };
  const fullResult: HealthCheckResult = { status: 'ok', info: {}, error: {}, details: {} };

  const healthService = {
    getEmptyResponse: jest.fn().mockReturnValue(emptyResult),
    checkHealth: jest.fn().mockResolvedValue(fullResult),
  };
  const configService = { get: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: HealthService, useValue: healthService },
        { provide: ConfigService, useValue: configService },
      ],
    }).compile();

    controller = module.get(HealthController);
  });

  it('returns the empty response when health checks are disabled', async () => {
    configService.get.mockReturnValue(false);

    await expect(controller.check()).resolves.toBe(emptyResult);
    expect(healthService.checkHealth).not.toHaveBeenCalled();
  });

  it('runs the health checks when they are enabled', async () => {
    configService.get.mockReturnValue(true);

    await expect(controller.check()).resolves.toBe(fullResult);
    expect(healthService.getEmptyResponse).not.toHaveBeenCalled();
  });
});
