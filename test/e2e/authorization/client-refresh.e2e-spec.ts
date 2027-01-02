import { JwtService } from '@nestjs/jwt';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import { AuthorizationPolicy } from '@/core/access/authorization-policy';

import { setCookies, tokenOf } from '../../support/auth-cookies';
import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';

import {
  AuthorizationTestModule,
  FakeAuthorizationPolicy,
  PROTECTED_URL,
} from './authorization-test.module';

const valid = { email: 'user@example.com', password: 'Secret123' };

describe('Client scenario: refresh only after 401 invalid_session (e2e)', () => {
  let app: NestFastifyApplication;
  let policy: FakeAuthorizationPolicy;
  let userId: string;
  let accessToken: string;
  let refreshToken: string;

  const getProtected = (access: string) =>
    app.inject({ method: 'GET', url: PROTECTED_URL, cookies: { access_token: access } });

  /** Same claims and options as TokenService signs, with `exp` shifted from now by the offset. */
  const signAccessToken = (expOffsetSeconds: number): Promise<string> => {
    const config = app.get(ConfigService);
    const now = Math.floor(Date.now() / 1000);
    return app.get(JwtService).signAsync(
      { sub: userId, token_use: 'access', iat: now - 1000, exp: now + expOffsetSeconds },
      {
        secret: config.get('JWT_ACCESS_SECRET'),
        algorithm: 'HS256',
        issuer: config.get('JWT_ISSUER'),
        audience: config.get('JWT_AUDIENCE'),
      },
    );
  };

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
  });

  afterAll(() => app?.close());

  it('control: the same helper with a future exp is accepted, so only expiry causes the 401', async () => {
    policy.grant(userId, 'test', 'read');

    const res = await getProtected(await signAccessToken(600));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ userId });
  });

  it('expired access → 401 invalid_session → refresh 204 → one retry with the new cookie → 200', async () => {
    policy.grant(userId, 'test', 'read');

    const first = await getProtected(await signAccessToken(-100));
    expect(first.statusCode).toBe(401);
    expect(first.json()).toMatchObject({ code: 'invalid_session' });
    expect(policy.calls).toBe(0);

    const refreshed = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      cookies: { refresh_token: refreshToken },
    });
    expect(refreshed.statusCode).toBe(204);

    const retry = await getProtected(tokenOf(refreshed, 'access_token'));
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual({ userId });
  });

  it('403 neither sets nor clears a cookie: nothing for the client to refresh', async () => {
    const res = await getProtected(accessToken);

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'permission_denied' });
    expect(setCookies(res)).toEqual([]);
  });
});
