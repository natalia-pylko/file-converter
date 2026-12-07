import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { UsersService } from '@/modules/users/users.service';

import { tokenOf } from '../../support/auth-cookies';
import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';
import { PROTECTED_URL, ProtectedTestModule } from '../../support/protected-test.module';

const valid = { email: 'user@example.com', password: 'Secret123' };
const INVALID_SESSION = {
  statusCode: 401,
  error: 'Unauthorized',
  message: 'Session is invalid or expired',
  code: 'invalid_session',
};

describe('Access token guard (e2e)', () => {
  let app: NestFastifyApplication;
  let accessToken: string;
  let refreshToken: string;
  let userId: string;

  const call = (
    options: { cookies?: Record<string, string>; headers?: Record<string, string> } = {},
  ) => app.inject({ method: 'GET', url: PROTECTED_URL, ...options });

  const withAccess = (token: string = accessToken) => call({ cookies: { access_token: token } });

  // A fresh app per test: the rate limit lives in memory.
  beforeEach(async () => {
    app = await createTestApp({ imports: [ProtectedTestModule] });
    await truncateTables(app, 'email_confirmations', 'users');
    await app.inject({ method: 'POST', url: '/auth/register', payload: valid });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: valid });
    accessToken = tokenOf(login, 'access_token');
    refreshToken = tokenOf(login, 'refresh_token');
    [{ id: userId }] = await app
      .get(DataSource)
      .query<{ id: string }[]>('SELECT id FROM users WHERE email = $1', [valid.email]);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('200: the handler gets the id of the authenticated user', async () => {
    const res = await withAccess();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ userId });
  });

  describe('401 invalid_session: one answer', () => {
    it.each([
      ['no cookie', () => call()],
      ['garbage', () => withAccess('garbage')],
      ['a refresh token in the access cookie', () => withAccess(refreshToken)],
      [
        'the token only in the Authorization header',
        () => call({ headers: { authorization: `Bearer ${accessToken}` } }),
      ],
    ])('%s', async (_case, send) => {
      const res = await send();

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(INVALID_SESSION);
    });

    it.each([
      ['a user who is no longer active', `UPDATE users SET status = 'pending' WHERE email = $1`],
      ['a deleted user', 'DELETE FROM users WHERE email = $1'],
    ])('%s, even with a token that has not expired', async (_case, sql) => {
      await app.get(DataSource).query(sql, [valid.email]);

      const res = await withAccess();
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(INVALID_SESSION);
    });
  });

  it('503, not 401, when the database is unavailable', async () => {
    jest
      .spyOn(app.get(UsersService), 'findStatusById')
      .mockRejectedValue(new Error('Connection terminated unexpectedly'));

    const res = await withAccess();
    expect(res.statusCode).toBe(503);
  });

  it('the global rate limit answers before the guard (429, not 401)', async () => {
    const limit = Number(process.env.THROTTLE_GLOBAL_LIMIT);
    const responses = await Promise.all(Array.from({ length: limit + 1 }, () => call()));

    expect(responses.filter((res) => res.statusCode === 401)).toHaveLength(limit);
    expect(responses.filter((res) => res.statusCode === 429)).toHaveLength(1);
  });

  it('logs the rejection category without any token', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    await withAccess(refreshToken);

    const logged = JSON.stringify(warn.mock.calls);
    // Different keys: a refresh token fails on the signature before its token_use is read.
    expect(logged).toContain('"event":"session_rejected","tokenUse":"access","reason":"signature"');
    expect(logged).not.toContain(refreshToken);
    expect(logged).not.toContain(accessToken);
  });

  it('OpenAPI: the route requires the access cookie and documents 401 and 503', async () => {
    type Operation = { security?: Record<string, unknown>[]; responses: Record<string, unknown> };
    const doc = (await app.inject({ method: 'GET', url: '/docs-json' })).json<{
      paths: Record<string, { get: Operation }>;
      components: { securitySchemes?: Record<string, { type: string; in: string; name: string }> };
    }>();

    const operation = doc.paths[PROTECTED_URL].get;
    expect(operation.security).toEqual([{ access_token: [] }]);
    expect(Object.keys(operation.responses)).toEqual(expect.arrayContaining(['401', '503']));
    expect(doc.components.securitySchemes?.access_token).toMatchObject({
      type: 'apiKey',
      in: 'cookie',
      name: 'access_token',
    });
  });
});
