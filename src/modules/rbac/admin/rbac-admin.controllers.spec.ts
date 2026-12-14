import { RbacGrantsController } from './rbac-grants.controller';
import { RbacPermissionsController } from './rbac-permissions.controller';
import { RbacRolesController } from './rbac-roles.controller';
import { RbacUserRolesController } from './rbac-user-roles.controller';

// Controllers only delegate; access, validation and status codes are proven in e2e.
describe('admin RBAC controllers delegate to their services', () => {
  const service = () => ({
    list: jest.fn(() => 'list'),
    create: jest.fn(() => 'create'),
    replace: jest.fn(() => 'replace'),
    remove: jest.fn(() => 'remove'),
    get: jest.fn(() => 'get'),
  });

  it.each([
    ['roles', RbacRolesController],
    ['permissions', RbacPermissionsController],
    ['grants', RbacGrantsController],
  ] as const)('%s: list, create, replace, remove', (_name, Controller) => {
    const s = service();
    const controller = new Controller(s as never);
    const body = {} as never;

    expect(controller.list()).toBe('list');
    expect(controller.create(body)).toBe('create');
    expect(controller.replace('id', body)).toBe('replace');
    expect(controller.remove('id')).toBe('remove');
    expect(s.replace).toHaveBeenCalledWith('id', body);
    expect(s.remove).toHaveBeenCalledWith('id');
  });

  it('user roles: get, replace with the role ids', () => {
    const s = service();
    const controller = new RbacUserRolesController(s as never);

    expect(controller.get('u1')).toBe('get');
    expect(controller.replace('u1', { roleIds: ['r1'] })).toBe('replace');
    expect(s.replace).toHaveBeenCalledWith('u1', ['r1']);
  });
});
