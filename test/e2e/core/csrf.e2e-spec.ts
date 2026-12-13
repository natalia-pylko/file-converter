import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';

import { createTestApp } from '../../support/create-test-app';

const CSRF_REJECTED = {
  statusCode: 403,
  error: 'Forbidden',
  message: 'Cross-origin request rejected',
  code: 'csrf_rejected',
};

describe('CSRF (e2e)', () => {
  let app: NestFastifyApplication;
  let trusted: string;

  // Probe: logout is a public POST that always answers 204 and needs no DB.
  const logout = (headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/auth/logout', headers: { host: 'api.local', ...headers } });

  beforeAll(async () => {
    app = await createTestApp();
    [trusted] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));
  });

  afterAll(async () => {
    await app?.close();
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['without Origin (curl, server clients)', {}],
    ['from the same origin', { origin: 'http://api.local' }],
  ])('passes a POST %s', async (_case, headers) => {
    expect((await logout(headers)).statusCode).toBe(204);
  });

  it('passes a trusted origin with X-CSRF-Protection: 1, with CORS headers', async () => {
    const res = await logout({ origin: trusted, 'x-csrf-protection': '1' });

    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(trusted);
  });

  it.each([
    ['a trusted origin without the header', () => ({ origin: trusted })],
    [
      'a trusted origin with X-CSRF-Protection: true',
      () => ({ origin: trusted, 'x-csrf-protection': 'true' }),
    ],
    [
      'an untrusted origin, even with the header',
      () => ({ origin: 'https://evil.example.com', 'x-csrf-protection': '1' }),
    ],
    [
      'a same-site neighbour that is not in CORS_ORIGINS',
      () => ({ origin: 'http://evil.api.local', 'x-csrf-protection': '1' }),
    ],
    ['a sandboxed page (Origin: null)', () => ({ origin: 'null', 'x-csrf-protection': '1' })],
    ['a cross-site browser request without Origin', () => ({ 'sec-fetch-site': 'cross-site' })],
  ])('403 csrf_rejected for %s, before the handler runs', async (_case, headers) => {
    const res = await logout(headers());

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(CSRF_REJECTED);
    // Logout would clear the cookies: no Set-Cookie proves the handler did not run.
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('does not check GET requests', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health/ready',
      headers: { origin: 'https://evil.example.com' },
    });

    expect(res.statusCode).not.toBe(403);
  });

  it('logs the rejection with its reason and origin', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    await logout({ origin: 'https://evil.example.com' });

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'csrf_rejected',
        reason: 'untrusted_origin',
        origin: 'https://evil.example.com',
      }),
    );
  });
});
