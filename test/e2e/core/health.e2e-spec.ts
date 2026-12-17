import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfigService } from '@/core/config/config.service';

import { createTestApp } from '../../support/create-test-app';

describe('GET /health (e2e)', () => {
  let app: NestFastifyApplication;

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

  it('is not rate limited: more probes than the global limit all get 200', async () => {
    const limit = Number(app.get(ConfigService).get('THROTTLE_GLOBAL_LIMIT'));

    for (let i = 0; i <= limit; i++) {
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
    }
  });
});
