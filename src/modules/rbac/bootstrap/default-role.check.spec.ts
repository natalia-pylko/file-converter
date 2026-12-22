import type { RbacPolicyRepository } from '../policy/rbac-policy.repository';
import { DefaultRoleCheck } from './default-role.check';

describe('DefaultRoleCheck', () => {
  const repository = { roleExists: jest.fn<Promise<boolean>, [string]>() };
  const check = new DefaultRoleCheck(repository as unknown as RbacPolicyRepository);

  it.each([true, false])('role `user` exists: %s → the same answer', async (exists) => {
    repository.roleExists.mockResolvedValue(exists);

    await expect(check.checkReady()).resolves.toBe(exists);
    expect(repository.roleExists).toHaveBeenCalledWith('user');
  });

  it('a failed read → not ready, no exception', async () => {
    repository.roleExists.mockRejectedValue(new Error('db down'));

    await expect(check.checkReady()).resolves.toBe(false);
  });
});
