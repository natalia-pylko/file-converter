import { RetryAfterException } from '@/core/http/errors/retry-after.exception';
import {
  AuthorizationUnavailableException,
  PermissionDeniedException,
} from '@/modules/authorization/authorization.exceptions';

import { TargetAccessCheck } from './target-access.check';
import type { TargetAccessRequest } from './target-access.types';
import { UserPermissionCheck } from './user-permission.check';

describe('TargetAccessCheck', () => {
  const calls: unknown[][] = [];
  const permissions = { require: jest.fn() };
  const hitLimit = jest.fn();
  const onRateLimited = jest.fn();
  const check = new TargetAccessCheck(permissions as unknown as UserPermissionCheck);

  const checkAccess = (overrides: Partial<TargetAccessRequest> = {}) =>
    check.checkAccess({
      actorUserId: 'u1',
      targetUserId: 'u1',
      operation: 'Op.run',
      anyAction: 'delete_any',
      hitLimit,
      onRateLimited,
      ...overrides,
    });

  beforeEach(() => {
    jest.resetAllMocks();
    calls.length = 0;
    permissions.require.mockImplementation((...args: unknown[]) => {
      calls.push(['permission', ...args]);
      return Promise.resolve();
    });
    hitLimit.mockImplementation((kind: string) => {
      calls.push(['limit', kind]);
      return Promise.resolve();
    });
  });

  it('own account: only the limit, no extra right', async () => {
    await expect(checkAccess()).resolves.toBe('own');

    expect(calls).toEqual([['limit', 'own']]);
  });

  it('own account with requireAny: the right first, then the limit', async () => {
    await expect(checkAccess({ requireAny: true })).resolves.toBe('own');

    expect(calls).toEqual([
      ['permission', 'u1', 'Op.run', 'delete_any'],
      ['limit', 'own'],
    ]);
  });

  it('someone else: the right first, then the limit, the target id stays out', async () => {
    await expect(checkAccess({ targetUserId: 'target-secret-id' })).resolves.toBe('foreign');

    expect(calls).toEqual([
      ['permission', 'u1', 'Op.run', 'delete_any'],
      ['limit', 'foreign'],
    ]);
  });

  it.each([new PermissionDeniedException(), new AuthorizationUnavailableException()])(
    'a failed permission check (%s) stops before the limit',
    async (failure) => {
      permissions.require.mockRejectedValue(failure);

      await expect(checkAccess({ targetUserId: 'u2' })).rejects.toBe(failure);
      expect(hitLimit).not.toHaveBeenCalled();
    },
  );

  it('over the limit: the event once with the kind, the same error rethrown', async () => {
    const failure = new RetryAfterException('slow down', 5);
    hitLimit.mockRejectedValue(failure);

    await expect(checkAccess({ targetUserId: 'u2' })).rejects.toBe(failure);
    expect(onRateLimited.mock.calls).toEqual([['foreign']]);
  });

  it('another limiter error passes through without a rate-limit event', async () => {
    const failure = new Error('redis down');
    hitLimit.mockRejectedValue(failure);

    await expect(checkAccess()).rejects.toBe(failure);
    expect(onRateLimited).not.toHaveBeenCalled();
  });
});
