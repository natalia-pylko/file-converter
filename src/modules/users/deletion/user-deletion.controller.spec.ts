import { BadRequestException } from '@nestjs/common';

import { PermissionDeniedException } from '@/modules/authorization/authorization.exceptions';

import type { UserPermissionCheck } from '../common/user-permission.check';
import { SelfReceiptRequiredException } from './deletion.exceptions';
import { UserDeletionAccess } from './user-deletion.access';
import { UserDeletionController } from './user-deletion.controller';
import type { UserDeletionService } from './user-deletion.service';

describe('UserDeletionController.status', () => {
  const actor = '6f1c2a4e-9a57-4c39-8a43-0b7f3e1d2c55';
  const target = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const receipt = 'a'.repeat(32);
  const byReceipt = { jobId: receipt, from: 'receipt' };
  const byUser = { jobId: receipt, from: 'user' };

  const permissions = { require: jest.fn() };
  const deletion = { statusByReceipt: jest.fn(), statusByUser: jest.fn() };
  const controller = new UserDeletionController(
    new UserDeletionAccess(permissions as unknown as UserPermissionCheck),
    deletion as unknown as UserDeletionService,
  );
  const status = async (actorUserId: string | undefined, userId: string, header: unknown) =>
    controller.status(actorUserId, { userId }, header);

  beforeEach(() => {
    jest.resetAllMocks();
    deletion.statusByReceipt.mockResolvedValue(byReceipt);
    deletion.statusByUser.mockResolvedValue(byUser);
  });

  it('admitted by receipt: reads by the receipt, asks for no right', async () => {
    await expect(status(undefined, target, receipt)).resolves.toBe(byReceipt);

    expect(deletion.statusByReceipt).toHaveBeenCalledWith(target, receipt);
    expect(permissions.require).not.toHaveBeenCalled();
    expect(deletion.statusByUser).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['missing', undefined],
    ['upper case', 'A'.repeat(32)],
    ['repeated', `${receipt}, ${receipt}`],
  ])('admitted by receipt, %s header → 400, no fallback to another lookup', async (_n, header) => {
    await expect(status(undefined, target, header)).rejects.toThrow(BadRequestException);

    expect(deletion.statusByReceipt).not.toHaveBeenCalled();
    expect(deletion.statusByUser).not.toHaveBeenCalled();
  });

  it('admitted by session: an empty header is ignored, delete_any is required', async () => {
    await expect(status(actor, target, '')).resolves.toBe(byUser);

    expect(permissions.require).toHaveBeenCalledWith(
      actor,
      'UserDeletionController.status',
      'delete_any',
    );
    expect(deletion.statusByReceipt).not.toHaveBeenCalled();
  });

  it('own id by session → self_receipt_required before the right is asked', async () => {
    await expect(status(actor, actor, undefined)).rejects.toThrow(SelfReceiptRequiredException);

    expect(permissions.require).not.toHaveBeenCalled();
    expect(deletion.statusByUser).not.toHaveBeenCalled();
  });

  it('without delete_any nothing is read', async () => {
    permissions.require.mockRejectedValue(new PermissionDeniedException());

    await expect(status(actor, target, undefined)).rejects.toThrow(PermissionDeniedException);

    expect(deletion.statusByUser).not.toHaveBeenCalled();
  });
});
