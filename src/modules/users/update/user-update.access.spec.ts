import {
  AuthorizationUnavailableException,
  PermissionDeniedException,
} from '@/modules/authorization/authorization.exceptions';

import { TargetAccessCheck } from '../common/target-access.check';
import { UserPermissionCheck } from '../common/user-permission.check';
import { UserUpdateAccess } from './user-update.access';
import { UserUpdateAudit } from './user-update.audit';
import { UserUpdateRateLimitedException } from './user-update.exceptions';
import { UserUpdateLimiter } from './user-update.limiter';

describe('UserUpdateAccess', () => {
  const calls: string[] = [];
  const permissions = { require: jest.fn() };
  const limiter = { hit: jest.fn() };
  const audit = { rateLimited: jest.fn() };
  const access = new UserUpdateAccess(
    new TargetAccessCheck(permissions as unknown as UserPermissionCheck),
    limiter as unknown as UserUpdateLimiter,
    audit as unknown as UserUpdateAudit,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    calls.length = 0;
    permissions.require.mockImplementation((_actor: string, _op: string, action: string) => {
      calls.push(action);
      return Promise.resolve();
    });
    limiter.hit.mockImplementation(() => {
      calls.push('limit');
      return Promise.resolve();
    });
  });

  it('own display name: no extra right, only the limit', async () => {
    await expect(access.checkAccess('u1', 'u1', ['displayName'], 'Op.run')).resolves.toBe('own');

    expect(calls).toEqual(['limit']);
  });

  it.each([[['email']], [['status']], [['displayName', 'email']]])(
    'own profile with %j: update_any is required even for yourself',
    async (fields) => {
      await access.checkAccess(
        'u1',
        'u1',
        fields as ('displayName' | 'email' | 'status')[],
        'Op.run',
      );

      expect(calls).toEqual(['update_any', 'limit']);
    },
  );

  it('someone else: update_any once, even with email and status, then the limit', async () => {
    await expect(access.checkAccess('u1', 'u2', ['email', 'status'], 'Op.run')).resolves.toBe(
      'foreign',
    );

    expect(permissions.require).toHaveBeenCalledWith('u1', 'Op.run', 'update_any');
    expect(calls).toEqual(['update_any', 'limit']);
  });

  it('without update_any: 403 and nothing is counted', async () => {
    permissions.require.mockRejectedValue(new PermissionDeniedException());

    await expect(access.checkAccess('u1', 'u2', ['displayName'], 'Op.run')).rejects.toBeInstanceOf(
      PermissionDeniedException,
    );
    expect(limiter.hit).not.toHaveBeenCalled();
  });

  it('a policy outage is 503 and nothing is counted', async () => {
    permissions.require.mockRejectedValue(new AuthorizationUnavailableException());

    await expect(access.checkAccess('u1', 'u1', ['status'], 'Op.run')).rejects.toBeInstanceOf(
      AuthorizationUnavailableException,
    );
    expect(limiter.hit).not.toHaveBeenCalled();
  });

  it('over the limit: 429 and one audit event without the target', async () => {
    limiter.hit.mockRejectedValue(new UserUpdateRateLimitedException(60));

    await expect(access.checkAccess('u1', 'u2', ['displayName'], 'Op.run')).rejects.toBeInstanceOf(
      UserUpdateRateLimitedException,
    );
    expect(audit.rateLimited).toHaveBeenCalledWith({
      actorUserId: 'u1',
      operation: 'Op.run',
      kind: 'foreign',
    });
  });

  it('a Redis failure passes through, not logged as a rate limit', async () => {
    const failure = new Error('redis down');
    limiter.hit.mockRejectedValue(failure);

    await expect(access.checkAccess('u1', 'u1', ['displayName'], 'Op.run')).rejects.toBe(failure);
    expect(audit.rateLimited).not.toHaveBeenCalled();
  });
});
