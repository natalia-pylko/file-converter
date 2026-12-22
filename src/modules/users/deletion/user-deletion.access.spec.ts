import { PermissionDeniedException } from '@/modules/authorization/authorization.exceptions';

import { UserPermissionCheck } from '../common/user-permission.check';
import { SelfConfirmationRequiredException } from './deletion.exceptions';
import { UserDeletionAccess } from './user-deletion.access';

describe('UserDeletionAccess.assertForeign', () => {
  const actor = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const other = '1c8d6e2f-2a3b-4c4d-9e5f-6a7b8c9d0e1f';
  const operation = 'UserDeletionController.remove';

  const permissions = { require: jest.fn() };
  const access = new UserDeletionAccess(permissions as unknown as UserPermissionCheck);
  const assert = (target: string) =>
    access.assertForeign(actor, target, operation, new SelfConfirmationRequiredException());

  beforeEach(() => jest.resetAllMocks());

  it('own id → the given error, even with delete_any (it is not asked)', async () => {
    await expect(assert(actor)).rejects.toThrow(SelfConfirmationRequiredException);
    expect(permissions.require).not.toHaveBeenCalled();
  });

  it('someone else without users@delete_any → the denial passes through', async () => {
    permissions.require.mockRejectedValue(new PermissionDeniedException());

    await expect(assert(other)).rejects.toThrow(PermissionDeniedException);
    expect(permissions.require).toHaveBeenCalledWith(actor, operation, 'delete_any');
  });

  it('someone else with users@delete_any → passes', async () => {
    await expect(assert(other)).resolves.toBeUndefined();
    expect(permissions.require).toHaveBeenCalledWith(actor, operation, 'delete_any');
  });
});
