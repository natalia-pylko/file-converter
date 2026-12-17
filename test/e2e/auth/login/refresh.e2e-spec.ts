import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { SessionService } from '@/modules/auth/session/session.service';

import { cookieNamed, setCookies, tokenOf } from '../../../support/auth-cookies';
import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';

const valid = { email: 'user@example.com', password: 'Secret123' };
const INVALID_SESSION = {
  statusCode: 401,
  error: 'Unauthorized',
  message: 'Session is invalid or expired',
  code: 'invalid_session',
};

describe('POST /auth/refresh (e2e)', () => {
  let app: NestFastifyApplication;
  let refreshToken: string;
  let accessToken: string;

  const refresh = (options: { cookies?: Record<string, string>; payload?: object } = {}) =>
    app.inject({ method: 'POST', url: '/auth/refresh', ...options });

  const withRefresh = (token: string = refreshToken) =>
    refresh({ cookies: { refresh_token: token } });

  const setStatus = (status: string) =>
    app
      .get(DataSource)
      .query('UPDATE users SET status = $1 WHERE email = $2', [status, valid.email]);

  // A fresh app per test: the rate limit lives in memory.
  beforeEach(async () => {
    app = await createTestApp();
    await truncateTables(app, 'email_confirmations', 'users');
    await app.inject({ method: 'POST', url: '/auth/register', payload: valid });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: valid });
    refreshToken = tokenOf(login, 'refresh_token');
    accessToken = tokenOf(login, 'access_token');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  describe('204: a new pair', () => {
    it('sets both cookies with the course attributes and returns no body', async () => {
      const res = await withRefresh();

      expect(res.statusCode).toBe(204);
      expect(res.body).toBe('');
      for (const [name, path, maxAge] of [
        ['access_token', '/', 900],
        ['refresh_token', '/auth/refresh', 2592000],
      ] as const) {
        const cookie = cookieNamed(res, name);
        expect(cookie).toContain(`Path=${path}`);
        expect(cookie).toContain(`Max-Age=${maxAge}`);
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('Secure');
        expect(cookie).toContain('SameSite=Strict');
        expect(cookie).not.toContain('Domain');
      }
    });

    it('the new access token authenticates the user, the new refresh token refreshes again', async () => {
      const res = await withRefresh();
      const sessions = app.get(SessionService);

      await expect(sessions.authenticate(tokenOf(res, 'access_token'), 'access')).resolves.toEqual(
        expect.any(String),
      );
      expect((await withRefresh(tokenOf(res, 'refresh_token'))).statusCode).toBe(204);
    });

    it('stateless: the previous refresh token still works after rotation (course 1.3.4)', async () => {
      expect((await withRefresh()).statusCode).toBe(204);
      expect((await withRefresh()).statusCode).toBe(204);
    });
  });

  describe('401 invalid_session: one answer, no cookies', () => {
    const expectRejected = (res: Awaited<ReturnType<typeof refresh>>) => {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(INVALID_SESSION);
      expect(setCookies(res)).toEqual([]);
    };

    it.each([
      ['no cookie', () => refresh()],
      ['garbage', () => withRefresh('garbage')],
      ['an access token in the refresh cookie', () => withRefresh(accessToken)],
      [
        'a refresh token in the access cookie',
        () => refresh({ cookies: { access_token: refreshToken } }),
      ],
      ['a refresh token in the body', () => refresh({ payload: { refreshToken } })],
    ])('%s', async (_case, send) => {
      expectRejected(await send());
    });

    it('a refresh token in the Authorization header is ignored', async () => {
      expectRejected(
        await app.inject({
          method: 'POST',
          url: '/auth/refresh',
          headers: { authorization: `Bearer ${refreshToken}` },
        }),
      );
    });

    it('a user who is no longer active', async () => {
      await setStatus('pending');

      expectRejected(await withRefresh());
    });

    it('a deleted user', async () => {
      await app.get(DataSource).query('DELETE FROM users WHERE email = $1', [valid.email]);

      expectRejected(await withRefresh());
    });
  });

  it('429 after 30 refreshes a minute per IP', async () => {
    const responses = await Promise.all(Array.from({ length: 31 }, () => refresh()));

    const limited = responses.filter((res) => res.statusCode === 429);
    expect(limited).toHaveLength(1);
    expect(responses.filter((res) => res.statusCode === 401)).toHaveLength(30);
    expect(limited[0].headers['retry-after-refresh']).toBeDefined();
  });

  it('503 without Set-Cookie when signing fails; the old cookie can be retried', async () => {
    jest.spyOn(app.get(JwtService), 'signAsync').mockRejectedValueOnce(new Error('kms down'));

    const failed = await withRefresh();
    expect(failed.statusCode).toBe(503);
    expect(setCookies(failed)).toEqual([]);

    expect((await withRefresh()).statusCode).toBe(204);
  });

  it('logs success and rejection without any token', async () => {
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );

    const ok = await withRefresh();
    await withRefresh(accessToken);

    const logged = JSON.stringify(spies.map((spy) => spy.mock.calls));
    expect(logged).toContain('refresh_succeeded');
    expect(logged).toContain('session_rejected');
    for (const token of [refreshToken, accessToken, tokenOf(ok, 'refresh_token')]) {
      expect(logged).not.toContain(token);
    }
  });
});
