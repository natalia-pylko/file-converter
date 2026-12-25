import { ExecutionContext, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';

import { Public } from '@/core/access/public.decorator';
import { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { CsrfCheck } from '@/core/http/csrf/csrf-check';
import { CsrfRejectedException } from '@/core/http/csrf/csrf-rejected.exception';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { SessionService } from '@/modules/auth/session/session.service';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import { AuthorizationAudit } from './authorization-audit';
import {
  AuthorizationPolicy,
  PolicyUnavailableError,
} from '../../core/access/authorization-policy';
import {
  AuthorizationUnavailableException,
  PermissionDeniedException,
  ReceiptRequiredException,
} from './authorization.exceptions';
import { AuthorizationGuard } from './authorization.guard';
import { PermissionCheck } from './permission-check';
import { ReceiptAccess, RequirePermission } from './require-permission.decorator';

const USER_ID = '6f1c2a4e-9a57-4c39-8a43-0b7f3e1d2c55';

class Routes {
  @Public()
  open(): void {}

  @RequirePermission('files', 'read')
  read(): void {}

  @ReceiptAccess('x-receipt', 'files', 'read')
  receipt(): void {}

  @ReceiptAccess('x-receipt')
  receiptOnly(): void {}

  @RequirePermission('files', 'delete', { replayHeader: 'Idempotency-Key' })
  replayable(): void {}

  @SetMetadata('unrelated', true)
  forgotten(): void {}
}

describe('AuthorizationGuard', () => {
  const calls: string[] = [];
  const sessions = { authenticate: jest.fn() };
  const csrf = { assert: jest.fn() };
  const policy = { authorize: jest.fn() };
  const audit = { denied: jest.fn(), granted: jest.fn(), unavailable: jest.fn() };
  const guard = new AuthorizationGuard(
    new Reflector(),
    sessions as unknown as SessionService,
    { read: () => 'jwt' } as unknown as AuthCookies,
    csrf as unknown as CsrfCheck,
    new PermissionCheck(
      policy as unknown as AuthorizationPolicy,
      audit as unknown as AuthorizationAudit,
    ),
    audit as unknown as AuthorizationAudit,
    new DatabaseOutageCheck({
      get: (key: string) => (key === 'POSTGRES_HOST' ? 'localhost' : 5432),
    } as ConfigService),
  );

  const run = (method: keyof Routes, headers: Record<string, string> = {}) => {
    const request = { headers } as FastifyRequest;
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => Routes.prototype[method],
      getClass: () => Routes,
    } as unknown as ExecutionContext;
    return { request, result: guard.canActivate(context) };
  };

  beforeEach(() => {
    jest.resetAllMocks();
    calls.length = 0;
    sessions.authenticate.mockImplementation(() => {
      calls.push('session');
      return Promise.resolve(USER_ID);
    });
    csrf.assert.mockImplementation(() => calls.push('csrf'));
    policy.authorize.mockImplementation(() => {
      calls.push('policy');
      return Promise.resolve({ allowed: true, policyVersion: 7 });
    });
  });

  it('protected: session → CSRF → policy, and the user id goes on the request', async () => {
    const { request, result } = run('read');

    await expect(result).resolves.toBe(true);
    expect(calls).toEqual(['session', 'csrf', 'policy']);
    expect(policy.authorize).toHaveBeenCalledWith(USER_ID, 'files', 'read');
    expect(request.userId).toBe(USER_ID);
    expect(audit.granted).toHaveBeenCalledWith(
      {
        actorUserId: USER_ID,
        operation: 'Routes.read',
        permission: 'files',
        action: 'read',
        policyVersion: 7,
      },
      false,
    );
  });

  it('401: neither CSRF nor the policy runs', async () => {
    sessions.authenticate.mockRejectedValue(new InvalidSessionException());

    const { request, result } = run('read');

    await expect(result).rejects.toBeInstanceOf(InvalidSessionException);
    expect(request.userId).toBeUndefined();
    expect(csrf.assert).not.toHaveBeenCalled();
    expect(policy.authorize).not.toHaveBeenCalled();
    expect(audit.unavailable).not.toHaveBeenCalled();
  });

  it('users table down: logged as `users`, the error goes on to the filter (503)', async () => {
    const outage = Object.assign(new Error('Connection terminated'), { code: '08006' });
    sessions.authenticate.mockRejectedValue(outage);

    await expect(run('read').result).rejects.toBe(outage);
    expect(audit.unavailable).toHaveBeenCalledWith('users', 'Routes.read');
    expect(policy.authorize).not.toHaveBeenCalled();
  });

  it('a non-HTTP error that is not a DB outage is rethrown and not blamed on `users`', async () => {
    const bug = new TypeError('verify is not a function');
    sessions.authenticate.mockRejectedValue(bug);

    await expect(run('read').result).rejects.toBe(bug);
    expect(audit.unavailable).not.toHaveBeenCalled();
  });

  it('a network error of another host is not blamed on `users`', async () => {
    const elsewhere = Object.assign(new Error('connect ECONNREFUSED'), {
      code: 'ECONNREFUSED',
      port: 6380,
      hostname: 'redis.local',
    });
    sessions.authenticate.mockRejectedValue(elsewhere);

    await expect(run('read').result).rejects.toBe(elsewhere);
    expect(audit.unavailable).not.toHaveBeenCalled();
  });

  it('CSRF rejected: the policy is not asked', async () => {
    csrf.assert.mockImplementation(() => {
      throw new CsrfRejectedException();
    });

    await expect(run('read').result).rejects.toBeInstanceOf(CsrfRejectedException);
    expect(policy.authorize).not.toHaveBeenCalled();
  });

  it('403 when the policy says no', async () => {
    policy.authorize.mockResolvedValue({ allowed: false, policyVersion: 7 });

    await expect(run('read').result).rejects.toBeInstanceOf(PermissionDeniedException);
    expect(audit.denied).toHaveBeenCalledWith(
      'permission_denied',
      expect.objectContaining({ actorUserId: USER_ID, policyVersion: 7 }),
    );
  });

  it('503 when the policy is unavailable, never an allow', async () => {
    policy.authorize.mockRejectedValue(new PolicyUnavailableError('rbac_version'));

    await expect(run('read').result).rejects.toBeInstanceOf(AuthorizationUnavailableException);
    expect(audit.unavailable).toHaveBeenCalledWith('rbac_version', 'Routes.read', USER_ID);
  });

  it('an unexpected policy error is 503 with the `policy` category and the bug logged, never an allow', async () => {
    const bug = new TypeError('boom');
    policy.authorize.mockRejectedValue(bug);

    const error: unknown = await run('read').result.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthorizationUnavailableException);
    expect((error as Error).cause).toBe(bug);
    expect(audit.unavailable).toHaveBeenCalledWith('policy', 'Routes.read', USER_ID, bug);
    expect(audit.granted).not.toHaveBeenCalled();
  });

  it('public: only CSRF, no session', async () => {
    await expect(run('open').result).resolves.toBe(true);
    expect(calls).toEqual(['csrf']);
  });

  it('receipt header present: only CSRF, no session and no policy', async () => {
    await expect(run('receipt', { 'x-receipt': 'secret' }).result).resolves.toBe(true);
    expect(calls).toEqual(['csrf']);
  });

  it('receipt header absent: the permission chain', async () => {
    await expect(run('receipt').result).resolves.toBe(true);
    expect(calls).toEqual(['session', 'csrf', 'policy']);
  });

  it('an empty receipt header is no receipt: the permission chain runs', async () => {
    await expect(run('receipt', { 'x-receipt': '  ' }).result).resolves.toBe(true);
    expect(calls).toEqual(['session', 'csrf', 'policy']);
  });

  it('receipt-only route without the header: 401 receipt_required, not invalid_session', async () => {
    await expect(run('receiptOnly').result).rejects.toBeInstanceOf(ReceiptRequiredException);
    expect(calls).toEqual([]);
  });

  describe('a route with a replay header', () => {
    const withKey = { 'idempotency-key': 'a'.repeat(32) };
    const noSession = () => sessions.authenticate.mockRejectedValue(new InvalidSessionException());

    it('a valid session: the header changes nothing, the permission chain runs', async () => {
      const { request, result } = run('replayable', withKey);

      await expect(result).resolves.toBe(true);
      expect(calls).toEqual(['session', 'csrf', 'policy']);
      expect(request.userId).toBe(USER_ID);
    });

    it('a valid session without the permission: 403, never a replay', async () => {
      policy.authorize.mockResolvedValue({ allowed: false, policyVersion: 7 });

      await expect(run('replayable', withKey).result).rejects.toBeInstanceOf(
        PermissionDeniedException,
      );
      expect(sessions.authenticate).toHaveBeenCalledTimes(2);
    });

    describe('the session ends between its check and the policy', () => {
      const deny = () => policy.authorize.mockResolvedValue({ allowed: false, policyVersion: 7 });
      const endsAfterFirstCheck = (error: Error) => {
        sessions.authenticate.mockResolvedValueOnce(USER_ID).mockRejectedValueOnce(error);
        deny();
      };

      it('a replay: let in without a user, no denial is logged', async () => {
        endsAfterFirstCheck(new InvalidSessionException());

        const { request, result } = run('replayable', withKey);

        await expect(result).resolves.toBe(true);
        expect(request.userId).toBeUndefined();
        expect(audit.denied).not.toHaveBeenCalled();
        expect(audit.granted).not.toHaveBeenCalled();
      });

      it('no key: 403, the session is not read again', async () => {
        endsAfterFirstCheck(new InvalidSessionException());

        await expect(run('replayable').result).rejects.toBeInstanceOf(PermissionDeniedException);
        expect(sessions.authenticate).toHaveBeenCalledTimes(1);
      });

      it('a route without a replay header: 403', async () => {
        endsAfterFirstCheck(new InvalidSessionException());

        await expect(run('read', withKey).result).rejects.toBeInstanceOf(PermissionDeniedException);
        expect(sessions.authenticate).toHaveBeenCalledTimes(1);
      });

      it('the users table goes down on the second read: the error goes on (503)', async () => {
        const outage = Object.assign(new Error('Connection terminated'), { code: '08006' });
        endsAfterFirstCheck(outage);

        await expect(run('replayable', withKey).result).rejects.toBe(outage);
        expect(audit.unavailable).toHaveBeenCalledWith('users', 'Routes.replayable');
      });
    });

    it('no session: only CSRF, let in without a user, the policy is not asked', async () => {
      noSession();

      const { request, result } = run('replayable', withKey);

      await expect(result).resolves.toBe(true);
      expect(calls).toEqual(['csrf']);
      expect(request.userId).toBeUndefined();
      expect(audit.granted).not.toHaveBeenCalled();
    });

    it('no session and another origin: 403', async () => {
      noSession();
      csrf.assert.mockImplementation(() => {
        throw new CsrfRejectedException();
      });

      const { request, result } = run('replayable', withKey);

      await expect(result).rejects.toBeInstanceOf(CsrfRejectedException);
      expect(request.userId).toBeUndefined();
      expect(policy.authorize).not.toHaveBeenCalled();
    });

    it.each([
      ['no header', {}],
      ['an empty header', { 'idempotency-key': '  ' }],
    ])('no session and %s: 401', async (_case, headers) => {
      noSession();

      await expect(run('replayable', headers).result).rejects.toBeInstanceOf(
        InvalidSessionException,
      );
    });

    it('the users table is down: the error goes on (503), not a replay', async () => {
      const outage = Object.assign(new Error('Connection terminated'), { code: '08006' });
      sessions.authenticate.mockRejectedValue(outage);

      await expect(run('replayable', withKey).result).rejects.toBe(outage);
      expect(audit.unavailable).toHaveBeenCalledWith('users', 'Routes.replayable');
      expect(csrf.assert).not.toHaveBeenCalled();
      expect(policy.authorize).not.toHaveBeenCalled();
    });

    it('a route that did not ask for it: the header does not replace the session', async () => {
      noSession();

      await expect(run('read', withKey).result).rejects.toBeInstanceOf(InvalidSessionException);
    });
  });

  it('no declaration: 503 route_configuration, nothing else runs', async () => {
    await expect(run('forgotten').result).rejects.toBeInstanceOf(AuthorizationUnavailableException);
    expect(audit.unavailable).toHaveBeenCalledWith('route_configuration', 'Routes.forgotten');
    expect(calls).toEqual([]);
  });
});
