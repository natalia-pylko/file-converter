import { PG_RESTRICT_VIOLATION, PG_UNIQUE_VIOLATION } from '@/core/database/postgres-errors';

import { inlineRunner, pgError, repo } from '../../../../../test/support/rbac-admin-doubles';
import { GRANTS_ROLE_FK } from '../../entities/grant.entity';
import { Role, ROLES_NAME_UNIQUE } from '../../entities/role.entity';
import { USER_ROLES_ROLE_FK } from '../../entities/user-role.entity';
import { RbacRolesService } from './rbac-roles.service';
import {
  RbacInUseException,
  RbacNameTakenException,
  RbacReservedNameException,
  RbacRoleNotFoundException,
} from '../common/rbac-admin.exceptions';

const ROLE = {
  id: 'r1',
  name: 'editor',
  description: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
} as Role;

describe('RbacRolesService', () => {
  let roles: ReturnType<typeof repo>;
  let service: RbacRolesService;

  beforeEach(() => {
    roles = repo();
    service = new RbacRolesService(roles as never, inlineRunner());
  });

  it('list maps rows to the response shape', async () => {
    roles.find.mockResolvedValue([ROLE]);

    await expect(service.list()).resolves.toEqual([ROLE]);
  });

  it('create stores a missing description as null', async () => {
    roles.save.mockImplementation((value: object) => ({ ...ROLE, ...value }));

    const created = await service.create({ name: 'editor' });

    expect(roles.create).toHaveBeenCalledWith({ name: 'editor', description: null });
    expect(created.name).toBe('editor');
  });

  it('a unique violation on the name is 409 rbac_name_taken', async () => {
    roles.save.mockRejectedValue(pgError(PG_UNIQUE_VIOLATION, ROLES_NAME_UNIQUE));

    await expect(service.create({ name: 'editor' })).rejects.toBeInstanceOf(RbacNameTakenException);
  });

  it('replace: 404 for a missing role; otherwise both fields are replaced', async () => {
    roles.findOneBy.mockResolvedValueOnce(null);
    await expect(service.replace('r1', { name: 'x' })).rejects.toBeInstanceOf(
      RbacRoleNotFoundException,
    );

    roles.findOneBy.mockResolvedValue({ ...ROLE, description: 'old' });
    roles.save.mockImplementation((value: Role) => value);
    await expect(service.replace('r1', { name: 'writer' })).resolves.toMatchObject({
      name: 'writer',
      description: null,
    });
  });

  it.each([GRANTS_ROLE_FK, USER_ROLES_ROLE_FK])(
    'remove: a RESTRICT on %s is 409 rbac_in_use',
    async (constraint) => {
      roles.findOneBy.mockResolvedValue(ROLE);
      roles.delete.mockRejectedValue(pgError(PG_RESTRICT_VIOLATION, constraint));

      await expect(service.remove('r1')).rejects.toBeInstanceOf(RbacInUseException);
    },
  );

  it('a system role keeps its name and is never deleted; its description may change', async () => {
    roles.findOneBy.mockResolvedValue({ ...ROLE, name: 'user' });
    roles.save.mockImplementation((value: Role) => value);

    await expect(service.replace('r1', { name: 'member' })).rejects.toBeInstanceOf(
      RbacReservedNameException,
    );
    await expect(service.remove('r1')).rejects.toBeInstanceOf(RbacReservedNameException);
    await expect(
      service.replace('r1', { name: 'user', description: 'All' }),
    ).resolves.toMatchObject({
      description: 'All',
    });
  });

  it('other errors pass through untouched', async () => {
    const boom = new Error('boom');
    roles.findOneBy.mockResolvedValue(ROLE);
    roles.delete.mockRejectedValue(boom);

    await expect(service.remove('r1')).rejects.toBe(boom);
  });
});
