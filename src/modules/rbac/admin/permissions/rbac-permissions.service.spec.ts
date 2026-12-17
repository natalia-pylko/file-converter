import { PG_RESTRICT_VIOLATION, PG_UNIQUE_VIOLATION } from '@/core/database/postgres-errors';

import { inlineRunner, pgError, repo } from '../../../../../test/support/rbac-admin-doubles';
import { GRANT_ACTIONS_PERMISSION_ACTION_FK } from '../../entities/grant-action.entity';
import { GRANTS_PERMISSION_FK } from '../../entities/grant.entity';
import { Permission, PERMISSIONS_NAME_UNIQUE } from '../../entities/permission.entity';
import { RbacPermissionsService } from './rbac-permissions.service';
import {
  RbacActionInUseException,
  RbacInUseException,
  RbacNameTakenException,
  RbacPermissionNotFoundException,
  RbacReservedNameException,
} from '../common/rbac-admin.exceptions';

const PERMISSION = {
  id: 'p1',
  name: 'reports',
  description: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
} as Permission;

describe('RbacPermissionsService', () => {
  let permissions: ReturnType<typeof repo>;
  let actions: ReturnType<typeof repo>;
  let service: RbacPermissionsService;

  beforeEach(() => {
    permissions = repo();
    actions = repo();
    service = new RbacPermissionsService(permissions as never, actions as never, inlineRunner());
  });

  it('list groups the actions by permission, sorted', async () => {
    permissions.find.mockResolvedValue([PERMISSION, { ...PERMISSION, id: 'p2', name: 'empty' }]);
    actions.find.mockResolvedValue([
      { permissionId: 'p1', name: 'read' },
      { permissionId: 'p1', name: 'export' },
    ]);

    const list = await service.list();

    expect(list.map((p) => p.actions)).toEqual([['export', 'read'], []]);
  });

  it('create stores the permission and one row per action', async () => {
    permissions.save.mockResolvedValue(PERMISSION);

    const created = await service.create({ name: 'reports', actions: ['read', 'export'] });

    expect(actions.insert).toHaveBeenCalledWith([
      { permissionId: 'p1', name: 'read' },
      { permissionId: 'p1', name: 'export' },
    ]);
    expect(created.actions).toEqual(['export', 'read']);
  });

  it('create: a taken name is 409 rbac_name_taken', async () => {
    permissions.save.mockRejectedValue(pgError(PG_UNIQUE_VIOLATION, PERMISSIONS_NAME_UNIQUE));

    await expect(service.create({ name: 'reports', actions: ['read'] })).rejects.toBeInstanceOf(
      RbacNameTakenException,
    );
  });

  it('replace deletes removed actions, inserts added ones and moves updatedAt', async () => {
    permissions.findOneBy.mockResolvedValue(PERMISSION);
    actions.findBy.mockResolvedValue([{ name: 'read' }, { name: 'export' }]);

    await service.replace('p1', { name: 'reports', actions: ['read', 'print'] });

    expect(actions.delete).toHaveBeenCalledWith({
      permissionId: 'p1',
      name: expect.anything() as unknown,
    });
    expect(actions.insert).toHaveBeenCalledWith([{ permissionId: 'p1', name: 'print' }]);
    expect(permissions.update).toHaveBeenCalledWith(
      { id: 'p1' },
      { updatedAt: expect.any(Function) as unknown },
    );
  });

  it('replace with the same actions touches no action rows', async () => {
    permissions.findOneBy.mockResolvedValue(PERMISSION);
    actions.findBy.mockResolvedValue([{ name: 'read' }]);

    await service.replace('p1', { name: 'reports', actions: ['read'] });

    expect(actions.delete).not.toHaveBeenCalled();
    expect(actions.insert).not.toHaveBeenCalled();
    expect(permissions.update).not.toHaveBeenCalled();
  });

  it('replace: 404 for a missing permission; an action in a grant is 409', async () => {
    permissions.findOneBy.mockResolvedValueOnce(null);
    await expect(service.replace('p1', { name: 'r', actions: ['read'] })).rejects.toBeInstanceOf(
      RbacPermissionNotFoundException,
    );

    permissions.findOneBy.mockResolvedValue(PERMISSION);
    actions.findBy.mockResolvedValue([{ name: 'read' }, { name: 'export' }]);
    actions.delete.mockRejectedValue(
      pgError(PG_RESTRICT_VIOLATION, GRANT_ACTIONS_PERMISSION_ACTION_FK),
    );
    await expect(
      service.replace('p1', { name: 'reports', actions: ['read'] }),
    ).rejects.toBeInstanceOf(RbacActionInUseException);
  });

  it('a system permission keeps its name and is never deleted', async () => {
    permissions.findOneBy.mockResolvedValue({ ...PERMISSION, name: 'users' });

    await expect(
      service.replace('p1', { name: 'accounts', actions: ['read'] }),
    ).rejects.toBeInstanceOf(RbacReservedNameException);
    await expect(service.remove('p1')).rejects.toBeInstanceOf(RbacReservedNameException);
  });

  it.each([GRANT_ACTIONS_PERMISSION_ACTION_FK, GRANTS_PERMISSION_FK])(
    'remove: a RESTRICT on %s is 409 rbac_in_use',
    async (constraint) => {
      permissions.findOneBy.mockResolvedValue(PERMISSION);
      permissions.delete.mockRejectedValue(pgError(PG_RESTRICT_VIOLATION, constraint));

      await expect(service.remove('p1')).rejects.toBeInstanceOf(RbacInUseException);
    },
  );
});
