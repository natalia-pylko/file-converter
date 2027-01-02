import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createTestApp } from '../../support/create-test-app';

describe('Default security headers (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(() => app?.close());

  it.each([
    ['an ordinary answer', '/health/live', 200],
    ['a request without a session', '/users/me', 401],
    ['an unknown route', '/no-such-route', 404],
  ])('%s: no-store and nosniff, no HSTS outside production', async (_case, url, status) => {
    const res = await app.inject({ method: 'GET', url });

    expect(res.statusCode).toBe(status);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeUndefined();
  });
});
