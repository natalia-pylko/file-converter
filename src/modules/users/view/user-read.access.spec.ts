import { AuthorizationAudit } from '@/modules/authorization/authorization-audit';
import {
  AuthorizationUnavailableException,
  PermissionDeniedException,
} from '@/modules/authorization/authorization.exceptions';
import { PermissionCheck } from '@/modules/authorization/permission-check';

import { UserReadAccess } from './user-read.access';
import { UserReadLimiter } from './user-read.limiter';
import { UserReadRateLimitedException } from './user-view.exceptions';
import { UsersAudit } from './users-audit';

describe('UserReadAccess', () => {
  const calls: string[] = [];
  const permissions = { decide: jest.fn() };
  const limiter = { hit: jest.fn() };
  const authorizationAudit = { denied: jest.fn() };
  const audit = { rateLimited: jest.fn() };
  const access = new UserReadAccess(
    permissions as unknown as PermissionCheck,
    limiter as unknown as UserReadLimiter,
    authorizationAudit as unknown as AuthorizationAudit,
    audit as unknown as UsersAudit,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    calls.length = 0;
    permissions.decide.mockImplementation(() => {
      calls.push('read_any');
      return Promise.resolve({ allowed: true, policyVersion: 4 });
    });
    limiter.hit.mockImplementation((_actor: string, kind: string) => {
      calls.push(`limit:${kind}`);
      return Promise.resolve();
    });
  });

  it('own profile: no read_any check, counted as own', async () => {
    await expect(access.assert('u1', 'u1', 'Op.run')).resolves.toBe('own');

    expect(permissions.decide).not.toHaveBeenCalled();
    expect(calls).toEqual(['limit:own']);
  });

  it('foreign profile with the right: read_any first, then the foreign limit', async () => {
    await expect(access.assert('u1', 'u2', 'Op.run')).resolves.toBe('foreign');

    expect(permissions.decide).toHaveBeenCalledWith('u1', 'Op.run', 'users', 'read_any');
    expect(calls).toEqual(['read_any', 'limit:foreign']);
  });

  it('foreign profile without the right: 403, logged, the limiter is not touched', async () => {
    permissions.decide.mockResolvedValue({ allowed: false, policyVersion: 4 });

    await expect(access.assert('u1', 'u2', 'Op.run')).rejects.toBeInstanceOf(
      PermissionDeniedException,
    );
    expect(limiter.hit).not.toHaveBeenCalled();
    expect(authorizationAudit.denied).toHaveBeenCalledWith('permission_denied', {
      actorUserId: 'u1',
      operation: 'Op.run',
      permission: 'users',
      action: 'read_any',
      policyVersion: 4,
    });
  });

  it('the denial and the log never name the target', async () => {
    permissions.decide.mockResolvedValue({ allowed: false, policyVersion: 4 });

    await access.assert('u1', 'target-secret-id', 'Op.run').catch(() => undefined);

    expect(JSON.stringify(authorizationAudit.denied.mock.calls)).not.toContain('target-secret-id');
  });

  it('foreign read with Redis down: read_any was asked first, then the limiter fails the request', async () => {
    limiter.hit.mockImplementation(() => {
      calls.push('limit:foreign');
      return Promise.reject(new Error('redis down'));
    });

    await expect(access.assert('u1', 'u2', 'Op.run')).rejects.toThrow('redis down');
    expect(calls).toEqual(['read_any', 'limit:foreign']);
  });

  it('ids that differ only in case are two users: a foreign read, as in the course', async () => {
    await expect(access.assert('abc-1', 'ABC-1', 'Op.run')).resolves.toBe('foreign');
    expect(permissions.decide).toHaveBeenCalledTimes(1);
  });

  it('a policy outage is 503 and nothing is counted', async () => {
    permissions.decide.mockRejectedValue(new AuthorizationUnavailableException());

    await expect(access.assert('u1', 'u2', 'Op.run')).rejects.toBeInstanceOf(
      AuthorizationUnavailableException,
    );
    expect(limiter.hit).not.toHaveBeenCalled();
  });

  it('over the limit: 429 and one audit event with the kind, no target', async () => {
    limiter.hit.mockRejectedValue(new UserReadRateLimitedException(5));

    await expect(access.assert('u1', 'u1', 'Op.run')).rejects.toBeInstanceOf(
      UserReadRateLimitedException,
    );
    expect(audit.rateLimited).toHaveBeenCalledWith({
      actorUserId: 'u1',
      operation: 'Op.run',
      kind: 'own',
    });
  });

  it('other limiter errors (Redis down) pass through unlogged as rate limits', async () => {
    const failure = new Error('redis down');
    limiter.hit.mockRejectedValue(failure);

    await expect(access.assert('u1', 'u1', 'Op.run')).rejects.toBe(failure);
    expect(audit.rateLimited).not.toHaveBeenCalled();
  });
});
