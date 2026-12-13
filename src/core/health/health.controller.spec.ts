import { Test, TestingModule } from '@nestjs/testing';
import { HealthCheckResult } from '@nestjs/terminus';

import { ConfigService } from '@/core/config/config.service';

import { HealthController } from './health.controller';
import { HealthService } from './health.service';

describe('HealthController', () => {
  let controller: HealthController;

  const fullResult: HealthCheckResult = { status: 'ok', info: {}, error: {}, details: {} };

  const healthService = {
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

  it('live answers ok without touching the health checks or config', () => {
    expect(controller.live()).toEqual({ status: 'ok' });
    expect(healthService.checkHealth).not.toHaveBeenCalled();
    expect(configService.get).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'ready runs the checks with dependencies=%s from HEALTH_CHECK_ENABLED',
    async (flag) => {
      configService.get.mockReturnValue(flag);

      await expect(controller.ready()).resolves.toBe(fullResult);
      expect(configService.get).toHaveBeenCalledWith('HEALTH_CHECK_ENABLED');
      expect(healthService.checkHealth).toHaveBeenCalledWith({ dependencies: flag });
    },
  );
});
