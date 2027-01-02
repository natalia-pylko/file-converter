import {
  AuthorizationUnavailableException,
  PermissionDeniedException,
} from '@/modules/authorization/authorization.exceptions';

import { TargetAccessCheck } from '../common/target-access.check';
import { UserPermissionCheck } from '../common/user-permission.check';
import { UserReadAccess } from './user-read.access';
import { UserReadLimiter } from './user-read.limiter';
import { UserReadRateLimitedException } from './user-view.exceptions';
import { UsersAudit } from './users-audit';

describe('UserReadAccess', () => {
  const calls: string[] = [];
  const permissions = { require: jest.fn() };
  const limiter = { hit: jest.fn() };
  const audit = { rateLimited: jest.fn() };
  const access = new UserReadAccess(
    new TargetAccessCheck(permissions as unknown as UserPermissionCheck),
    limiter as unknown as UserReadLimiter,
    audit as unknown as UsersAudit,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    calls.length = 0;
    permissions.require.mockImplementation((_actor: string, _op: string, action: string) => {
      calls.push(action);
      return Promise.resolve();
    });
    limiter.hit.mockImplementation((_actor: string, kind: string) => {
      calls.push(`limit:${kind}`);
      return Promise.resolve();
    });
  });

  it('own profile: no read_any check, counted as own', async () => {
    await expect(access.checkAccess('u1', 'u1', 'Op.run')).resolves.toBe('own');

    expect(permissions.require).not.toHaveBeenCalled();
    expect(calls).toEqual(['limit:own']);
  });

  it('foreign profile with the right: read_any first, then the foreign limit', async () => {
    await expect(access.checkAccess('u1', 'u2', 'Op.run')).resolves.toBe('foreign');

    expect(permissions.require).toHaveBeenCalledWith('u1', 'Op.run', 'read_any');
    expect(calls).toEqual(['read_any', 'limit:foreign']);
  });

  it('foreign profile without the right: 403 and the limiter is not touched', async () => {
    permissions.require.mockRejectedValue(new PermissionDeniedException());

    await expect(access.checkAccess('u1', 'u2', 'Op.run')).rejects.toBeInstanceOf(
      PermissionDeniedException,
    );
    expect(limiter.hit).not.toHaveBeenCalled();
  });

  it('the target id is never passed to the permission check', async () => {
    await access.checkAccess('u1', 'target-secret-id', 'Op.run');

    expect(JSON.stringify(permissions.require.mock.calls)).not.toContain('target-secret-id');
  });

  it('foreign read with Redis down: read_any was asked first, then the limiter fails the request', async () => {
    limiter.hit.mockImplementation(() => {
      calls.push('limit:foreign');
      return Promise.reject(new Error('redis down'));
    });

    await expect(access.checkAccess('u1', 'u2', 'Op.run')).rejects.toThrow('redis down');
    expect(calls).toEqual(['read_any', 'limit:foreign']);
  });

  it('compares ids as given (the param DTO lowercases UUIDs first): another case is a foreign read', async () => {
    await expect(access.checkAccess('abc-1', 'ABC-1', 'Op.run')).resolves.toBe('foreign');
    expect(permissions.require).toHaveBeenCalledTimes(1);
  });

  it('a policy outage is 503 and nothing is counted', async () => {
    permissions.require.mockRejectedValue(new AuthorizationUnavailableException());

    await expect(access.checkAccess('u1', 'u2', 'Op.run')).rejects.toBeInstanceOf(
      AuthorizationUnavailableException,
    );
    expect(limiter.hit).not.toHaveBeenCalled();
  });

  it('over the limit: 429 and one audit event with the kind, no target', async () => {
    limiter.hit.mockRejectedValue(new UserReadRateLimitedException(5));

    await expect(access.checkAccess('u1', 'u1', 'Op.run')).rejects.toBeInstanceOf(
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

    await expect(access.checkAccess('u1', 'u1', 'Op.run')).rejects.toBe(failure);
    expect(audit.rateLimited).not.toHaveBeenCalled();
  });
});
