import { PG_UNIQUE_VIOLATION } from '@/core/database/postgres-errors';

import { inlineRunner, pgError, repo } from '../../../../../test/support/rbac-admin-doubles';
import { Grant, GRANTS_ROLE_PERMISSION_UNIQUE } from '../../entities/grant.entity';
import { RbacGrantsService } from './rbac-grants.service';
import {
  RbacActionNotInPermissionException,
  RbacGrantExistsException,
  RbacGrantNotFoundException,
  RbacPermissionNotFoundException,
  RbacRoleNotFoundException,
} from '../common/rbac-admin.exceptions';

const GRANT = {
  id: 'g1',
  roleId: 'r1',
  permissionId: 'p1',
  allActions: false,
  createdAt: new Date(0),
  updatedAt: new Date(0),
} as Grant;
const BODY = { roleId: 'r1', permissionId: 'p1' };

describe('RbacGrantsService', () => {
  let grants: ReturnType<typeof repo>;
  let grantActions: ReturnType<typeof repo>;
  let actions: ReturnType<typeof repo>;
  let roles: ReturnType<typeof repo>;
  let permissions: ReturnType<typeof repo>;
  let service: RbacGrantsService;

  beforeEach(() => {
    [grants, grantActions, actions, roles, permissions] = [repo(), repo(), repo(), repo(), repo()];
    roles.existsBy.mockResolvedValue(true);
    permissions.existsBy.mockResolvedValue(true);
    service = new RbacGrantsService(
      grants as never,
      grantActions as never,
      actions as never,
      roles as never,
      permissions as never,
      inlineRunner(),
    );
  });

  it('list attaches action names per grant; all-actions grants show []', async () => {
    grants.find.mockResolvedValue([GRANT, { ...GRANT, id: 'g2', allActions: true }]);
    grantActions.find.mockResolvedValue([
      { grantId: 'g1', permissionAction: { name: 'read' } },
      { grantId: 'g1', permissionAction: { name: 'export' } },
    ]);

    const list = await service.list();

    expect(list.map((g) => g.actions)).toEqual([['export', 'read'], []]);
  });

  it('create without actions: all actions, no action rows', async () => {
    grants.save.mockImplementation((value: object) => ({ ...GRANT, ...value }));

    const created = await service.create(BODY);

    expect(created).toMatchObject({ allActions: true, actions: [] });
    expect(grantActions.insert).not.toHaveBeenCalled();
  });

  it('create with actions inserts one row per resolved action', async () => {
    actions.findBy.mockResolvedValue([{ id: 'a1' }]);
    grants.save.mockImplementation((value: object) => ({ ...GRANT, ...value }));

    const created = await service.create({ ...BODY, actions: ['read'] });

    expect(grantActions.insert).toHaveBeenCalledWith([{ grantId: 'g1', permissionActionId: 'a1' }]);
    expect(created).toMatchObject({ allActions: false, actions: ['read'] });
  });

  it('404 for a missing role or permission; 400 for an action of another permission', async () => {
    roles.existsBy.mockResolvedValueOnce(false);
    await expect(service.create(BODY)).rejects.toBeInstanceOf(RbacRoleNotFoundException);

    permissions.existsBy.mockResolvedValueOnce(false);
    await expect(service.create(BODY)).rejects.toBeInstanceOf(RbacPermissionNotFoundException);

    actions.findBy.mockResolvedValue([]);
    await expect(service.create({ ...BODY, actions: ['manage'] })).rejects.toBeInstanceOf(
      RbacActionNotInPermissionException,
    );
  });

  it('a unique violation on the pair is 409 rbac_grant_exists (create and replace)', async () => {
    grants.save.mockRejectedValue(pgError(PG_UNIQUE_VIOLATION, GRANTS_ROLE_PERMISSION_UNIQUE));
    await expect(service.create(BODY)).rejects.toBeInstanceOf(RbacGrantExistsException);

    grants.findOneBy.mockResolvedValue(GRANT);
    grants.update.mockRejectedValue(pgError(PG_UNIQUE_VIOLATION, GRANTS_ROLE_PERMISSION_UNIQUE));
    await expect(service.replace('g1', BODY)).rejects.toBeInstanceOf(RbacGrantExistsException);
  });

  it('replace swaps the action rows and returns the stored grant', async () => {
    grants.findOneBy.mockResolvedValue(GRANT);
    actions.findBy.mockResolvedValue([{ id: 'a2' }]);

    const replaced = await service.replace('g1', { ...BODY, actions: ['export'] });

    expect(grantActions.delete).toHaveBeenCalledWith({ grantId: 'g1' });
    expect(grantActions.insert).toHaveBeenCalledWith([{ grantId: 'g1', permissionActionId: 'a2' }]);
    expect(replaced.actions).toEqual(['export']);
  });

  it('replace and remove: 404 for a missing grant', async () => {
    grants.findOneBy.mockResolvedValue(null);

    await expect(service.replace('g1', BODY)).rejects.toBeInstanceOf(RbacGrantNotFoundException);
    await expect(service.remove('g1')).rejects.toBeInstanceOf(RbacGrantNotFoundException);
  });

  it('remove deletes the grant (its action rows cascade)', async () => {
    grants.findOneBy.mockResolvedValue(GRANT);

    await service.remove('g1');

    expect(grants.delete).toHaveBeenCalledWith({ id: 'g1' });
  });
});
