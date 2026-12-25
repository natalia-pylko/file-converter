import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { AuthorizationPolicy } from '@/core/access/authorization-policy';
import { UsersService } from '@/modules/users/users.service';

import { tokenOf } from '../../support/auth-cookies';
import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';

import {
  AuthorizationTestModule,
  FakeAuthorizationPolicy,
  PROTECTED_URL,
} from './authorization-test.module';

const valid = { email: 'user@example.com', password: 'Secret123' };
const INVALID_SESSION = {
  statusCode: 401,
  error: 'Unauthorized',
  message: 'Session is invalid or expired',
  code: 'invalid_session',
};

describe('Authorization: the access check (e2e)', () => {
  let app: NestFastifyApplication;
  let policy: FakeAuthorizationPolicy;
  let accessToken: string;
  let refreshToken: string;
  let userId: string;

  const call = (
    options: { cookies?: Record<string, string>; headers?: Record<string, string> } = {},
  ) => app.inject({ method: 'GET', url: PROTECTED_URL, ...options });

  const withAccess = (token: string = accessToken) => call({ cookies: { access_token: token } });

  beforeAll(async () => {
    policy = new FakeAuthorizationPolicy();
    app = await createTestApp({
      imports: [AuthorizationTestModule],
      overrides: [{ provide: AuthorizationPolicy, useValue: policy }],
    });
  });

  beforeEach(async () => {
    policy.reset();
    await truncateTables(app, 'email_confirmations', 'users');
    await app.inject({ method: 'POST', url: '/auth/register', payload: valid });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: valid });
    accessToken = tokenOf(login, 'access_token');
    refreshToken = tokenOf(login, 'refresh_token');
    [{ id: userId }] = await app
      .get(DataSource)
      .query<{ id: string }[]>('SELECT id FROM users WHERE email = $1', [valid.email]);
    policy.grant(userId, 'test', 'read');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => app?.close());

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
      expect(policy.calls).toBe(0);
    });

    it.each([
      ['a user who is no longer active', `UPDATE users SET status = 'pending' WHERE email = $1`],
      ['a deleted user', 'DELETE FROM users WHERE email = $1'],
    ])('%s, even with a token that has not expired', async (_case, sql) => {
      await app.get(DataSource).query(sql, [valid.email]);

      const res = await withAccess();
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(INVALID_SESSION);
      expect(policy.calls).toBe(0);
    });
  });

  it('503, not 401, when the database is unavailable', async () => {
    jest
      .spyOn(app.get(UsersService), 'findStatusById')
      .mockRejectedValue(new Error('Connection terminated unexpectedly'));

    const res = await withAccess();
    expect(res.statusCode).toBe(503);
    expect(policy.calls).toBe(0);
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
});
