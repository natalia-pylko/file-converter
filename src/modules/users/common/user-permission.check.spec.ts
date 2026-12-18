import { AuthorizationAudit } from '@/modules/authorization/authorization-audit';
import {
  AuthorizationUnavailableException,
  PermissionDeniedException,
} from '@/modules/authorization/authorization.exceptions';
import { PermissionCheck } from '@/modules/authorization/permission-check';

import { UserPermissionCheck } from './user-permission.check';

describe('UserPermissionCheck', () => {
  const permissions = { decide: jest.fn() };
  const audit = { denied: jest.fn() };
  const check = new UserPermissionCheck(
    permissions as unknown as PermissionCheck,
    audit as unknown as AuthorizationAudit,
  );

  beforeEach(() => jest.clearAllMocks());

  it('allowed: asks the policy for users@<action> and logs nothing', async () => {
    permissions.decide.mockResolvedValue({ allowed: true, policyVersion: 4 });

    await expect(check.require('u1', 'Op.run', 'update_any')).resolves.toBeUndefined();
    expect(permissions.decide).toHaveBeenCalledWith('u1', 'Op.run', 'users', 'update_any');
    expect(audit.denied).not.toHaveBeenCalled();
  });

  it('denied: 403 and one permission_denied event with the action and policy version', async () => {
    permissions.decide.mockResolvedValue({ allowed: false, policyVersion: 4 });

    await expect(check.require('u1', 'Op.run', 'read_any')).rejects.toBeInstanceOf(
      PermissionDeniedException,
    );
    expect(audit.denied).toHaveBeenCalledWith('permission_denied', {
      actorUserId: 'u1',
      operation: 'Op.run',
      permission: 'users',
      action: 'read_any',
      policyVersion: 4,
    });
  });

  it('a policy outage passes through as 503, not as a denial', async () => {
    permissions.decide.mockRejectedValue(new AuthorizationUnavailableException());

    await expect(check.require('u1', 'Op.run', 'read_any')).rejects.toBeInstanceOf(
      AuthorizationUnavailableException,
    );
    expect(audit.denied).not.toHaveBeenCalled();
  });
});
