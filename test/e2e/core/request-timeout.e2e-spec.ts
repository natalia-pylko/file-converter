import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfigService } from '@/core/config/config.service';

import { createTestApp } from '../../support/create-test-app';

describe('Time to receive a request (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(() => app?.close());

  it('the server uses the configured limit (Fastify itself sets none)', () => {
    const limit = app.get(ConfigService).get('HTTP_REQUEST_TIMEOUT_MS');

    expect(limit).toBeGreaterThanOrEqual(60_000);
    expect(app.getHttpServer().requestTimeout).toBe(limit);
  });
});
