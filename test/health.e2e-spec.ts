import { Test } from '@nestjs/testing';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { initializeTransactionalContext, StorageDriver } from 'typeorm-transactional';

import { AppModule } from '@/core/app/app.module';
import { ConfigService } from '@/core/config/config.service';

describe('GET /health (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(() => {
    // Same as main.ts: must run before the DataSource is created.
    initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });
  });

  // A fresh app per test: the throttler counter lives in memory,
  // so each test starts with an empty limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    await app?.close();
  });

  it('returns 200 with status ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok' });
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
