import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfigService } from '@/core/config/config.service';

import { createTestApp } from '../../support/create-test-app';
import { deadRedisOverride } from '../../support/redis-down';

const logout = (app: NestFastifyApplication, remoteAddress = '10.0.0.7') =>
  app.inject({ method: 'POST', url: '/auth/logout', remoteAddress });

describe('Throttler in Redis (e2e)', () => {
  const apps: NestFastifyApplication[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it('two app instances share one per-IP limit', async () => {
    apps.push(await createTestApp(), await createTestApp());
    const [first, second] = apps;
    const limit = first.get(ConfigService).get('THROTTLE_GLOBAL_LIMIT');

    for (let i = 0; i < limit; i++) {
      expect((await logout(first)).statusCode).toBe(204);
    }

    // In process memory the second instance would start from zero.
    const res = await logout(second);
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect((await logout(second, '10.0.0.8')).statusCode).toBe(204);
  });

  it('answers 503, not 500, when Redis is down', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    apps.push(await createTestApp({ overrides: [deadRedisOverride()] }));

    const res = await logout(apps[0]);

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      statusCode: 503,
      message: 'Service temporarily unavailable',
      error: 'Service Unavailable',
    });
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});
