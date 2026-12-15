import { AuthorizationPolicy, PolicyUnavailableError } from '@/core/access/authorization-policy';

import { AuthorizationAudit } from './authorization-audit';
import { AuthorizationUnavailableException } from './authorization.exceptions';
import { PermissionCheck } from './permission-check';

describe('PermissionCheck.decide', () => {
  const policy = { authorize: jest.fn() };
  const audit = { unavailable: jest.fn() };
  const check = new PermissionCheck(
    policy as unknown as AuthorizationPolicy,
    audit as unknown as AuthorizationAudit,
  );

  beforeEach(() => jest.clearAllMocks());

  it('returns the decision of the policy as it is, allowed or not', async () => {
    policy.authorize.mockResolvedValueOnce({ allowed: false, policyVersion: 7 });

    await expect(check.decide('u1', 'Op.run', 'users', 'read_any')).resolves.toEqual({
      allowed: false,
      policyVersion: 7,
    });
    expect(policy.authorize).toHaveBeenCalledWith('u1', 'users', 'read_any');
    expect(audit.unavailable).not.toHaveBeenCalled();
  });

  it('a policy outage is 503 with the dependency logged, never allow', async () => {
    const cause = new PolicyUnavailableError('rbac_snapshot');
    policy.authorize.mockRejectedValueOnce(cause);

    const failure = await check
      .decide('u1', 'Op.run', 'users', 'read_any')
      .catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(AuthorizationUnavailableException);
    expect((failure as AuthorizationUnavailableException).cause).toBe(cause);
    expect(audit.unavailable).toHaveBeenCalledWith('rbac_snapshot', 'Op.run', 'u1');
  });

  it('any other error is a bug behind the same 503, logged with its error', async () => {
    const bug = new TypeError('boom');
    policy.authorize.mockRejectedValueOnce(bug);

    await expect(check.decide('u1', 'Op.run', 'users', 'read_any')).rejects.toBeInstanceOf(
      AuthorizationUnavailableException,
    );
    expect(audit.unavailable).toHaveBeenCalledWith('policy', 'Op.run', 'u1', bug);
  });
});
