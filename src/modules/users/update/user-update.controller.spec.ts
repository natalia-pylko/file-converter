import { updateUserBodyPipe } from './dto/update-user-body';
import { UserUpdateAccess } from './user-update.access';
import { UserUpdateController } from './user-update.controller';
import { UserUpdateService } from './user-update.service';

describe('UserUpdateController', () => {
  const access = { checkAccess: jest.fn() };
  const updates = { update: jest.fn() };
  const controller = new UserUpdateController(
    access as unknown as UserUpdateAccess,
    updates as unknown as UserUpdateService,
  );
  const pipe = updateUserBodyPipe;

  /** Body as the route gets it: through the strict pipe, like in a request. */
  const patch = async (actor: string, target: string, raw: object) =>
    controller.update(actor, { userId: target }, await pipe.transform(raw));

  beforeEach(() => {
    jest.resetAllMocks();
    access.checkAccess.mockResolvedValue('own');
  });

  it('passes only the sent fields to the access check (unsent DTO fields do not count)', async () => {
    await patch('u1', 'u1', { displayName: 'Ada' });

    expect(access.checkAccess).toHaveBeenCalledWith(
      'u1',
      'u1',
      ['displayName'],
      'UserUpdateController.update',
    );
  });

  it('null is a sent field: clearing the name is still a change', async () => {
    await patch('u1', 'u1', { displayName: null });

    expect(access.checkAccess).toHaveBeenCalledWith(
      'u1',
      'u1',
      ['displayName'],
      expect.any(String),
    );
  });

  it('email and status are passed on, so the access check can ask for update_any', async () => {
    await patch('u1', 'u1', { email: 'a@b.co', status: 'blocked' });

    expect(access.checkAccess).toHaveBeenCalledWith(
      'u1',
      'u1',
      ['email', 'status'],
      expect.any(String),
    );
  });

  it('checks access before the update, and the update gets the kind it returned', async () => {
    const order: string[] = [];
    access.checkAccess.mockImplementation(() => {
      order.push('access');
      return Promise.resolve('foreign');
    });
    updates.update.mockImplementation(() => {
      order.push('update');
      return Promise.resolve({});
    });

    await patch('u1', 'u2', { displayName: 'Ada' });

    expect(order).toEqual(['access', 'update']);
    expect(updates.update).toHaveBeenCalledWith(
      'u2',
      expect.objectContaining({ displayName: 'Ada' }),
      { actorUserId: 'u1', operation: 'UserUpdateController.update', kind: 'foreign' },
    );
  });

  it('a refused access check stops before the update', async () => {
    access.checkAccess.mockRejectedValue(new Error('403'));

    await expect(patch('u1', 'u2', { displayName: 'Ada' })).rejects.toThrow('403');
    expect(updates.update).not.toHaveBeenCalled();
  });
});
