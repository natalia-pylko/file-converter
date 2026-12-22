import { inlineRunner, repo } from '../../../../../test/support/rbac-admin-doubles';
import { RbacUserRolesService } from './rbac-user-roles.service';
import {
  RbacRoleNotFoundException,
  RbacUserBeingDeletedException,
  RbacUserNotFoundException,
} from '../common/rbac-admin.exceptions';

describe('RbacUserRolesService', () => {
  let users: { findStatusById: jest.Mock };
  let roles: ReturnType<typeof repo>;
  let userRoles: ReturnType<typeof repo>;
  let service: RbacUserRolesService;

  beforeEach(() => {
    [roles, userRoles] = [repo(), repo()];
    users = { findStatusById: jest.fn().mockResolvedValue({ id: 'u1', status: 'active' }) };
    service = new RbacUserRolesService(
      users as never,
      roles as never,
      userRoles as never,
      inlineRunner(),
    );
  });

  it('get returns sorted role ids; 404 for a missing user', async () => {
    userRoles.find.mockResolvedValue([{ roleId: 'r2' }, { roleId: 'r1' }]);
    await expect(service.get('u1')).resolves.toEqual({ userId: 'u1', roleIds: ['r1', 'r2'] });

    users.findStatusById.mockResolvedValue(null);
    await expect(service.get('u1')).rejects.toBeInstanceOf(RbacUserNotFoundException);
  });

  it('replace swaps all rows; [] only deletes', async () => {
    roles.countBy.mockResolvedValue(2);
    await service.replace('u1', ['r1', 'r2']);
    expect(userRoles.delete).toHaveBeenCalledWith({ userId: 'u1' });
    expect(userRoles.insert).toHaveBeenCalledWith([
      { userId: 'u1', roleId: 'r1' },
      { userId: 'u1', roleId: 'r2' },
    ]);

    userRoles.insert.mockClear();
    await expect(service.replace('u1', [])).resolves.toEqual({ userId: 'u1', roleIds: [] });
    expect(userRoles.insert).not.toHaveBeenCalled();
  });

  it('replace: 404 for a missing user or role, nothing deleted', async () => {
    users.findStatusById.mockResolvedValueOnce(null);
    await expect(service.replace('u1', [])).rejects.toBeInstanceOf(RbacUserNotFoundException);

    roles.countBy.mockResolvedValue(1);
    await expect(service.replace('u1', ['r1', 'missing'])).rejects.toBeInstanceOf(
      RbacRoleNotFoundException,
    );
    expect(userRoles.delete).not.toHaveBeenCalled();
  });

  it.each(['deleting', 'deleted'])(
    'replace: 409 for a %s user, also with [], nothing changed',
    async (status) => {
      users.findStatusById.mockResolvedValue({ id: 'u1', status });
      roles.countBy.mockResolvedValue(1);

      await expect(service.replace('u1', ['r1'])).rejects.toBeInstanceOf(
        RbacUserBeingDeletedException,
      );
      await expect(service.replace('u1', [])).rejects.toBeInstanceOf(RbacUserBeingDeletedException);
      expect(userRoles.delete).not.toHaveBeenCalled();
      expect(userRoles.insert).not.toHaveBeenCalled();
    },
  );

  it('replace: the roles of a blocked user are replaced', async () => {
    users.findStatusById.mockResolvedValue({ id: 'u1', status: 'blocked' });
    roles.countBy.mockResolvedValue(1);

    await service.replace('u1', ['r1']);

    expect(userRoles.delete).toHaveBeenCalledWith({ userId: 'u1' });
    expect(userRoles.insert).toHaveBeenCalledWith([{ userId: 'u1', roleId: 'r1' }]);
  });
});
