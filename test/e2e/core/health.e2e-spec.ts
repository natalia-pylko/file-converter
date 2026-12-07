import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfigService } from '@/core/config/config.service';

import { createTestApp } from '../../support/create-test-app';

describe('GET /health (e2e)', () => {
  let app: NestFastifyApplication;

  // A fresh app per test: the throttler counter lives in memory,
  // so each test starts with an empty limit.
  beforeEach(async () => {
    app = await createTestApp();
  });

  afterEach(async () => {
    await app?.close();
  });

  it('returns 200 with the database up', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'ok',
      details: { database: { status: 'up' } },
    });
  });

  it('returns 429 once the global rate limit is exceeded', async () => {
    const limit = Number(app.get(ConfigService).get('THROTTLE_GLOBAL_LIMIT'));

    for (let i = 0; i < limit; i++) {
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
    }

    const blocked = await app.inject({ method: 'GET', url: '/health' });
    expect(blocked.statusCode).toBe(429);
  });
});
