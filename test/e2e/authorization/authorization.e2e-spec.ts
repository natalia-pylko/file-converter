import { Logger, Type } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';
import { requestContext } from '@/core/logging/request-context';
import { AuthorizationPolicy } from '@/modules/authorization/authorization-policy';
import { UsersService } from '@/modules/users/users.service';

import { tokenOf } from '../../support/auth-cookies';
import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';
import {
  MisconfiguredTestModule,
  misconfiguredCalls,
} from '../../support/misconfigured-test.module';

import {
  AuthorizationTestModule,
  FakeAuthorizationPolicy,
  handled,
  MISSING_OWNER,
  PROTECTED_URL,
  RECEIPT_HEADER,
} from './authorization-test.module';

const valid = { email: 'user@example.com', password: 'Secret123' };
const PERMISSION_DENIED = {
  statusCode: 403,
  error: 'Forbidden',
  message: 'Not allowed',
  code: 'permission_denied',
};
const AUTHORIZATION_UNAVAILABLE = {
  statusCode: 503,
  error: 'Service Unavailable',
  message: 'Access cannot be checked right now, try again later',
  code: 'authorization_unavailable',
};
const OTHER_ORIGIN = 'https://evil.example.com';

describe('Authorization: the chain after the access check (e2e)', () => {
  let app: NestFastifyApplication;
  let policy: FakeAuthorizationPolicy;
  let accessToken: string;
  let userId: string;
  let trusted: string;

  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url, cookies: { access_token: accessToken }, headers });

  const post = (headers: Record<string, string>, cookies: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: PROTECTED_URL,
      headers: { host: 'api.local', ...headers },
      cookies,
    });

  async function start(options: { imports?: Type[]; fake?: boolean }) {
    policy = new FakeAuthorizationPolicy();
    app = await createTestApp({
      imports: options.imports ?? [AuthorizationTestModule],
      overrides: options.fake === false ? [] : [{ provide: AuthorizationPolicy, useValue: policy }],
    });
    [trusted] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));
    await truncateTables(app, 'email_confirmations', 'users');
    await app.inject({ method: 'POST', url: '/auth/register', payload: valid });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: valid });
    accessToken = tokenOf(login, 'access_token');
    [{ id: userId }] = await app
      .get(DataSource)
      .query<{ id: string }[]>('SELECT id FROM users WHERE email = $1', [valid.email]);
    handled.length = 0;
  }

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  describe('with the test policy', () => {
    beforeEach(() => start({}));

    it('200 when one of the rights matches; the handler gets the user id', async () => {
      policy.grant(userId, 'test', 'read');

      const res = await get(PROTECTED_URL);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ userId });
      expect(handled).toEqual(['whoAmI']);
    });

    it('403 permission_denied without the right; the handler does not run', async () => {
      const res = await get(PROTECTED_URL);

      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
      expect(handled).toEqual([]);
    });

    it('a revoked right stops the next request without a new JWT, a new one opens it', async () => {
      policy.grant(userId, 'test', 'read');
      expect((await get(PROTECTED_URL)).statusCode).toBe(200);

      policy.revoke(userId, 'test', 'read');
      expect((await get(PROTECTED_URL)).statusCode).toBe(403);

      policy.grant(userId, 'test', 'read');
      expect((await get(PROTECTED_URL)).statusCode).toBe(200);
    });

    it.each(['rbac_version', 'rbac_snapshot'] as const)(
      '503 authorization_unavailable when the policy (%s) cannot be read; no old rights',
      async (dependency) => {
        policy.grant(userId, 'test', 'read');
        policy.failWith(dependency);
        const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();

        const res = await get(PROTECTED_URL);

        expect(res.statusCode).toBe(503);
        expect(res.json()).toEqual(AUTHORIZATION_UNAVAILABLE);
        expect(handled).toEqual([]);
        expect(error).toHaveBeenCalledWith(
          expect.objectContaining({ event: 'authorization_unavailable', dependency }),
        );
      },
    );

    it('503 from the users table: the policy is not asked', async () => {
      jest
        .spyOn(app.get(UsersService), 'findStatusById')
        .mockRejectedValue(new Error('Connection terminated unexpectedly'));
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      const res = await get(PROTECTED_URL);

      expect(res.statusCode).toBe(503);
      expect(policy.calls).toBe(0);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'authorization_unavailable', dependency: 'users' }),
      );
    });

    it('logs the denial with the decision fields and without the token', async () => {
      // AppLogger adds requestId from this context when it prints, so capture it at the call.
      let loggedRequestId: string | undefined;
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {
        loggedRequestId = requestContext.requestId();
      });

      const res = await get(PROTECTED_URL);

      expect(loggedRequestId).toEqual(expect.any(String));
      expect(loggedRequestId).toBe(res.headers['x-request-id']);
      expect(warn).toHaveBeenCalledWith({
        message: 'Access denied: permission_denied on AuthorizationTestController.whoAmI',
        event: 'authorization_denied',
        result: 'denied',
        category: 'permission_denied',
        actorUserId: userId,
        operation: 'AuthorizationTestController.whoAmI',
        permission: 'test',
        action: 'read',
        policyVersion: policy.version,
      });
      expect(JSON.stringify(warn.mock.calls)).not.toContain(accessToken);
    });

    it('logs a granted critical operation at log level', async () => {
      policy.grant(userId, 'test', 'read');
      const log = jest.spyOn(Logger.prototype, 'log');

      expect((await get('/test/critical')).statusCode).toBe(200);
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'authorization_granted', result: 'granted' }),
      );
    });

    describe('CSRF runs after the identity', () => {
      it('cross-origin POST without a cookie → 401, not 403', async () => {
        const res = await post({ origin: OTHER_ORIGIN });

        expect(res.statusCode).toBe(401);
        expect(res.json()).toMatchObject({ code: 'invalid_session' });
        expect(policy.calls).toBe(0);
      });

      it('untrusted origin with a valid session → 403 csrf_rejected; the policy is not asked', async () => {
        policy.grant(userId, 'test', 'write');

        const res = await post(
          { origin: OTHER_ORIGIN, 'x-csrf-protection': '1' },
          { access_token: accessToken },
        );

        expect(res.statusCode).toBe(403);
        expect(res.json()).toMatchObject({ code: 'csrf_rejected' });
        expect(policy.calls).toBe(0);
        expect(handled).toEqual([]);
      });

      it('trusted origin with X-CSRF-Protection: 1 → 200', async () => {
        policy.grant(userId, 'test', 'write');

        const res = await post(
          { origin: trusted, 'x-csrf-protection': '1' },
          { access_token: accessToken },
        );

        expect(res.statusCode).toBe(200);
      });
    });

    describe('public routes', () => {
      it('a broken access cookie does not matter', async () => {
        accessToken = 'garbage';

        const res = await get('/test/public');

        expect(res.statusCode).toBe(200);
        expect(policy.calls).toBe(0);
      });

      it('logout with a broken access cookie still answers 204', async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/auth/logout',
          cookies: { access_token: 'garbage' },
        });

        expect(res.statusCode).toBe(204);
      });

      it('login with a broken access cookie gets its own answer, not invalid_session', async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/auth/login',
          payload: { email: `nobody-${Date.now()}@example.com`, password: valid.password },
          cookies: { access_token: 'garbage' },
        });

        expect(res.statusCode).toBe(401);
        expect(res.json()).toMatchObject({ code: 'invalid_credentials' });
      });
    });

    describe('receipt routes', () => {
      it('with the header: no session and no policy, the handler checks the receipt', async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/test/receipt',
          headers: { [RECEIPT_HEADER]: 'any' },
        });

        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ via: 'receipt' });
        expect(policy.calls).toBe(0);
      });

      it('without the header: the usual chain by the permission', async () => {
        expect((await get('/test/receipt')).statusCode).toBe(403);

        policy.grant(userId, 'test', 'read');
        const res = await get('/test/receipt');

        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ via: 'session' });
      });

      it('receipt only, without the header → 401 receipt_required (not invalid_session: no refresh)', async () => {
        const res = await get('/test/receipt-only');

        expect(res.statusCode).toBe(401);
        expect(res.json()).toMatchObject({ code: 'receipt_required' });
        expect(handled).toEqual([]);
      });

      it('an empty receipt header is no receipt: the permission chain answers', async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/test/receipt',
          headers: { [RECEIPT_HEADER]: '' },
        });

        expect(res.statusCode).toBe(401);
        expect(res.json()).toMatchObject({ code: 'invalid_session' });
        expect(handled).toEqual([]);
      });

      it('a changing receipt request from an untrusted origin → 403 csrf_rejected', async () => {
        const send = (headers: Record<string, string>) =>
          app.inject({
            method: 'POST',
            url: '/test/receipt-only',
            headers: { host: 'api.local', [RECEIPT_HEADER]: 'any', ...headers },
          });

        const rejected = await send({ origin: OTHER_ORIGIN, 'x-csrf-protection': '1' });
        expect(rejected.statusCode).toBe(403);
        expect(rejected.json()).toMatchObject({ code: 'csrf_rejected' });
        expect(handled).toEqual([]);

        expect((await send({ origin: trusted, 'x-csrf-protection': '1' })).statusCode).toBe(200);
      });
    });

    describe('errors after the access check keep their status', () => {
      beforeEach(() => policy.grant(userId, 'test', 'read'));

      it('a business error stays 409, not 401/403', async () => {
        const res = await get('/test/conflict');

        expect(res.statusCode).toBe(409);
        expect(handled).toEqual(['conflict']);
      });

      it('a validation error stays 400 after the access check', async () => {
        expect((await get('/test/count?n=abc')).statusCode).toBe(400);
        expect((await get('/test/count?n=3')).json()).toEqual({ n: 3 });
      });
    });

    describe('ownership in the handler', () => {
      const OTHER_USER = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';

      it('own resource → 200', async () => {
        policy.grant(userId, 'test', 'read');

        const res = await get(`/test/owned/${userId}`);

        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ ok: true });
      });

      it("another user's resource → 403 ownership_denied and a log without the owner", async () => {
        policy.grant(userId, 'test', 'read');
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

        const res = await get(`/test/owned/${OTHER_USER}`);

        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual({
          statusCode: 403,
          error: 'Forbidden',
          message: 'Not allowed for this resource',
          code: 'ownership_denied',
        });
        expect(warn).toHaveBeenCalledWith(
          expect.objectContaining({
            category: 'ownership_denied',
            actorUserId: userId,
            operation: 'AuthorizationTestController.owned',
          }),
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain(accessToken);
      });

      it('missing resource with the right → 404', async () => {
        policy.grant(userId, 'test', 'read');

        const res = await get(`/test/owned/${MISSING_OWNER}`);

        expect(res.statusCode).toBe(404);
        expect(handled).toEqual(['owned']);
      });

      it('missing resource without the right → 403 permission_denied; the resource is not read', async () => {
        const res = await get(`/test/owned/${MISSING_OWNER}`);

        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual(PERMISSION_DENIED);
        expect(handled).toEqual([]);
      });
    });
  });

  it('a route without a declaration → 503 and a route_configuration log; never runs', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    await start({ imports: [MisconfiguredTestModule] });

    const res = await get('/test-misconfigured/forgotten');

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual(AUTHORIZATION_UNAVAILABLE);
    expect(misconfiguredCalls).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'authorization_unavailable',
        dependency: 'route_configuration',
      }),
    );
  });

  it('until RBAC exists, the app policy answers 503 to every protected route', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    await start({ fake: false });

    const res = await get(PROTECTED_URL);

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual(AUTHORIZATION_UNAVAILABLE);
  });
});
