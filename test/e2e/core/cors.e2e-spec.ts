import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';

import { createTestApp } from '../../support/create-test-app';

describe('CORS (e2e)', () => {
  let app: NestFastifyApplication;

  /** Browser preflight before a cross-origin POST with JSON body. */
  const preflight = (origin: string) =>
    app.inject({
      method: 'OPTIONS',
      url: '/auth/register',
      headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('allows a trusted origin from CORS_ORIGINS, with cookies', async () => {
    const [trusted] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));

    const res = await preflight(trusted);

    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(trusted);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('lets a trusted origin send the CSRF header', async () => {
    const [trusted] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));

    const res = await app.inject({
      method: 'OPTIONS',
      url: '/auth/logout',
      headers: {
        origin: trusted,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'x-csrf-protection',
      },
    });

    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-headers']).toContain('x-csrf-protection');
  });

  it.each([
    ['DELETE', 'idempotency-key'],
    ['GET', 'deletion-receipt'],
  ])('lets a trusted origin send the %s header %s', async (method, header) => {
    const [trusted] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));
    const ask = (origin: string) =>
      app.inject({
        method: 'OPTIONS',
        url: '/users/0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e',
        headers: {
          origin,
          'access-control-request-method': method,
          'access-control-request-headers': header,
        },
      });

    const res = await ask(trusted);

    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-headers']).toContain(header);
    const foreign = await ask('https://evil.example.com');
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not allow an unknown origin', async () => {
    const res = await preflight('https://evil.example.com');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('exposes X-Request-Id, the headers of a converted file and Retry-After to browser code', async () => {
    const [trusted] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));

    const res = await app.inject({
      method: 'GET',
      url: '/health/ready',
      headers: { origin: trusted },
    });

    expect(String(res.headers['access-control-expose-headers']).split(', ')).toEqual([
      'x-request-id',
      'content-disposition',
      'x-transformation-id',
      'x-save-status',
      'retry-after',
      'retry-after-register',
      'retry-after-resend',
      'retry-after-confirm',
      'retry-after-login',
      'retry-after-refresh',
      'retry-after-deletionstatus',
      'retry-after-userlist',
    ]);
  });
});
