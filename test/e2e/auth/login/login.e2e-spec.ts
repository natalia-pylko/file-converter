import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { SessionService } from '@/modules/auth/session/session.service';

import { cookieNamed, setCookies, tokenOf } from '../../../support/auth-cookies';
import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';

const valid = { email: 'user@example.com', password: 'Secret123' };
const OTHER_IP = '10.0.0.2';

describe('POST /auth/login, POST /auth/logout (e2e)', () => {
  let app: NestFastifyApplication;

  const register = (body: object = valid) =>
    app.inject({ method: 'POST', url: '/auth/register', payload: body });

  const login = (body: object = valid, remoteAddress?: string) =>
    app.inject({ method: 'POST', url: '/auth/login', payload: body, remoteAddress });

  const logout = (cookies?: Record<string, string>) =>
    app.inject({ method: 'POST', url: '/auth/logout', cookies });

  // A fresh app per test: closing the second instance (429 test) leaves the shared
  // typeorm-transactional DataSource closed for an app that lives on.
  beforeEach(async () => {
    app = await createTestApp();
    await truncateTables(app, 'email_confirmations', 'users');
    await register(); // confirmation is off in e2e env: the user is active
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  describe('204: direct login', () => {
    it('sets both cookies with the course attributes and returns no body', async () => {
      const res = await login();

      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
      const access = cookieNamed(res, 'access_token');
      const refresh = cookieNamed(res, 'refresh_token');
      for (const [cookie, path, maxAge] of [
        [access, '/', 900],
        [refresh, '/auth/refresh', 2592000],
      ] as const) {
        expect(cookie).toContain(`Path=${path}`);
        expect(cookie).toContain(`Max-Age=${maxAge}`);
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('Secure');
        expect(cookie).toContain('SameSite=Strict');
        expect(cookie).not.toContain('Domain');
      }
    });

    it('the access cookie authenticates the user; the refresh cookie is not an access token', async () => {
      const res = await login();
      const [userId] = await app
        .get(DataSource)
        .query<{ id: string }[]>('SELECT id FROM users WHERE email = $1', [valid.email]);
      const sessions = app.get(SessionService);

      await expect(sessions.authenticate(tokenOf(res, 'access_token'), 'access')).resolves.toBe(
        userId.id,
      );
      await expect(
        sessions.authenticate(tokenOf(res, 'refresh_token'), 'access'),
      ).rejects.toThrow();
    });

    it('normalizes the email like registration', async () => {
      const res = await login({ ...valid, email: '  User@Example.COM ' });

      expect(res.statusCode).toBe(204);
    });
  });

  describe('401 invalid_credentials: one answer', () => {
    it('unknown email, wrong password and a pending user get the same body and no cookies', async () => {
      await register({ email: 'pending@example.com', password: valid.password });
      await app
        .get(DataSource)
        .query(`UPDATE users SET status = 'pending' WHERE email = 'pending@example.com'`);

      const responses = [
        await login({ ...valid, email: 'nobody@example.com' }),
        await login({ ...valid, password: 'Wrong1234' }),
        await login({ ...valid, email: 'pending@example.com' }),
      ];

      for (const res of responses) {
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual({
          statusCode: 401,
          error: 'Unauthorized',
          message: 'Invalid email or password',
          code: 'invalid_credentials',
        });
        expect(setCookies(res)).toEqual([]);
      }
    });

    it('does not trim the password', async () => {
      const res = await login({ ...valid, password: ` ${valid.password} ` });

      expect(res.statusCode).toBe(401);
    });
  });

  describe('400', () => {
    it.each([
      ['invalid email', { email: 'not-an-email', password: valid.password }],
      ['missing password', { email: valid.email }],
      ['empty password', { email: valid.email, password: '' }],
    ])('%s', async (_case, body) => {
      const res = await login(body);

      expect(res.statusCode).toBe(400);
      expect(setCookies(res)).toEqual([]);
    });
  });

  describe('429', () => {
    it('after 5 failures for email + IP: even the right password waits, another IP does not', async () => {
      for (let n = 0; n < 5; n++) {
        expect((await login({ ...valid, password: 'Wrong1234' })).statusCode).toBe(401);
      }

      const blocked = await login();
      expect(blocked.statusCode).toBe(429);
      // The client can tell this lock from the per-IP limit, which has no code.
      expect(blocked.json()).toMatchObject({ code: 'too_many_login_failures' });
      const retryAfter = Number(blocked.headers['retry-after']);
      expect(retryAfter).toBeGreaterThan(890);
      expect(retryAfter).toBeLessThanOrEqual(900);
      expect(setCookies(blocked)).toEqual([]);

      expect((await login(valid, OTHER_IP)).statusCode).toBe(204);
    });

    it('another app instance sees the same failures (counters in Redis)', async () => {
      for (let n = 0; n < 5; n++) {
        expect((await login({ ...valid, password: 'Wrong1234' })).statusCode).toBe(401);
      }

      const second = await createTestApp();
      try {
        const res = await second.inject({ method: 'POST', url: '/auth/login', payload: valid });
        expect(res.statusCode).toBe(429);
        expect(res.json()).toMatchObject({ code: 'too_many_login_failures' });
      } finally {
        await second.close();
      }
    });

    it('30 logins a minute per IP, whatever the email', async () => {
      const responses = await Promise.all(
        Array.from({ length: 31 }, (_, n) => login({ ...valid, email: `u${n}@example.com` })),
      );

      const limited = responses.filter((res) => res.statusCode === 429);
      expect(limited).toHaveLength(1);
      expect(responses.filter((res) => res.statusCode === 401)).toHaveLength(30);
      // The throttler names its header after the limit (see OpenAPI).
      expect(limited[0].headers['retry-after-login']).toBeDefined();
    });
  });

  it('logs neither the email nor the password nor a token', async () => {
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );

    await login({ ...valid, email: 'nobody@example.com' });
    await login({ ...valid, password: 'Wrong1234' });
    const ok = await login();

    const logged = JSON.stringify(spies.map((spy) => spy.mock.calls));
    expect(logged).toContain('login_failed');
    expect(logged).toContain('login_succeeded');
    for (const secret of ['nobody@example.com', valid.email, 'Wrong1234', valid.password]) {
      expect(logged).not.toContain(secret);
    }
    const accessToken = tokenOf(ok, 'access_token');
    expect(logged).not.toContain(accessToken);
  });

  describe('POST /auth/logout', () => {
    it('204 without cookies: both are expired with the same Path, Secure and SameSite', async () => {
      const res = await logout();

      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
      for (const [name, path] of [
        ['access_token', '/'],
        ['refresh_token', '/auth/refresh'],
      ]) {
        const cookie = cookieNamed(res, name);
        expect(cookie).toMatch(new RegExp(`^${name}=;`));
        expect(cookie).toContain('Max-Age=0');
        expect(cookie).toContain(`Path=${path}`);
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('Secure');
        expect(cookie).toContain('SameSite=Strict');
      }
    });

    it('204 with invalid cookies too', async () => {
      const res = await logout({ access_token: 'garbage', refresh_token: 'garbage' });

      expect(res.statusCode).toBe(204);
      expect(setCookies(res)).toHaveLength(2);
    });
  });
});
