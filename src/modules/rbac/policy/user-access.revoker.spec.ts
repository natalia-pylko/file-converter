import { Repository } from 'typeorm';
import { runOnTransactionCommit } from 'typeorm-transactional';

import { LastRbacManagerException } from '../admin/common/rbac-admin.exceptions';
import { UserRole } from '../entities/user-role.entity';
import { RbacAudit } from '../rbac-audit';
import { RbacPolicyRepository } from './rbac-policy.repository';
import { UserAccessRevoker } from './user-access.revoker';

// Unit tests have no transactional context; the lock, rollback and MANDATORY are proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
  runOnTransactionCommit: jest.fn(),
}));

describe('UserAccessRevoker', () => {
  const userId = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const repository = {
    lockState: jest.fn(),
    hasActiveRbacManager: jest.fn(),
    bumpVersion: jest.fn(),
  };
  const userRoles = { delete: jest.fn() };
  const audit = { versionChanged: jest.fn() };
  const revoker = new UserAccessRevoker(
    repository as unknown as RbacPolicyRepository,
    userRoles as unknown as Repository<UserRole>,
    audit as unknown as RbacAudit,
  );
  const commit = () => jest.mocked(runOnTransactionCommit).mock.calls.forEach(([hook]) => hook());

  beforeEach(() => {
    jest.resetAllMocks();
    repository.bumpVersion.mockResolvedValue(7);
  });

  it('lockPolicy takes the version row lock', async () => {
    await revoker.lockPolicy();

    expect(repository.lockState).toHaveBeenCalledTimes(1);
  });

  it('deletes the roles, bumps the version and reports it only on commit, without ids', async () => {
    repository.hasActiveRbacManager.mockResolvedValue(true);

    await revoker.revokeAllRoles(userId);

    expect(userRoles.delete).toHaveBeenCalledWith({ userId });
    expect(repository.bumpVersion).toHaveBeenCalledTimes(1);
    expect(audit.versionChanged).not.toHaveBeenCalled();
    commit();
    expect(audit.versionChanged.mock.calls).toEqual([[7, 'user_deletion']]);
  });

  it('refuses when the change takes the last manager away: no bump, no event', async () => {
    repository.hasActiveRbacManager.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await expect(revoker.revokeAllRoles(userId)).rejects.toThrow(LastRbacManagerException);

    expect(repository.bumpVersion).not.toHaveBeenCalled();
    expect(runOnTransactionCommit).not.toHaveBeenCalled();
  });

  it('removeLeftovers: rows deleted → one bump, reported on commit without ids', async () => {
    userRoles.delete.mockResolvedValue({ affected: 2 });

    await revoker.removeLeftovers(userId);

    expect(userRoles.delete).toHaveBeenCalledWith({ userId });
    expect(repository.bumpVersion).toHaveBeenCalledTimes(1);
    expect(audit.versionChanged).not.toHaveBeenCalled();
    commit();
    expect(audit.versionChanged.mock.calls).toEqual([[7, 'user_deletion']]);
  });

  it('removeLeftovers: no rows → no bump, no event', async () => {
    userRoles.delete.mockResolvedValue({ affected: 0 });

    await revoker.removeLeftovers(userId);

    expect(userRoles.delete).toHaveBeenCalledWith({ userId });
    expect(repository.bumpVersion).not.toHaveBeenCalled();
    expect(runOnTransactionCommit).not.toHaveBeenCalled();
  });

  it('allows the change when there was no manager before it', async () => {
    repository.hasActiveRbacManager.mockResolvedValue(false);

    await revoker.revokeAllRoles(userId);

    expect(repository.bumpVersion).toHaveBeenCalledTimes(1);
  });
});
