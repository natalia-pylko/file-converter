import { Logger } from '@nestjs/common';

import { AdminKit, startAdminApp } from './rbac-admin-test-kit';

const ROLES = '/admin/rbac/roles';
const MISSING = '0b6f3a52-6a0e-4a43-9d36-2a3c8f1d7e11';

interface RoleBody {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

describe('Admin RBAC roles (e2e)', () => {
  let kit: AdminKit;

  const roleId = async (name: string): Promise<string> =>
    (await kit.asAdmin('GET', ROLES)).json<RoleBody[]>().find((r) => r.name === name)!.id;

  beforeEach(async () => {
    kit = await startAdminApp();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await kit?.app.close();
  });

  it('create → list → replace → delete with course status codes and body shape', async () => {
    const created = await kit.asAdmin('POST', ROLES, {
      name: '  Editors ',
      description: '  Edits content  ',
    });
    expect(created.statusCode).toBe(201);
    const role = created.json<RoleBody>();
    expect(role).toEqual({
      id: expect.any(String) as unknown,
      name: 'editors',
      description: 'Edits content',
      createdAt: expect.any(String) as unknown,
      updatedAt: expect.any(String) as unknown,
    });

    const list = await kit.asAdmin('GET', ROLES);
    expect(list.statusCode).toBe(200);
    expect(list.json<RoleBody[]>().map((r) => r.name)).toEqual(['admin', 'editors', 'user']);

    const replaced = await kit.asAdmin('PUT', `${ROLES}/${role.id}`, { name: 'writers' });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json()).toMatchObject({ id: role.id, name: 'writers', description: null });

    const deleted = await kit.asAdmin('DELETE', `${ROLES}/${role.id}`);
    expect(deleted.statusCode).toBe(204);
    expect(deleted.body).toBe('');
  });

  it('every write bumps the version once; a rejected one leaves it', async () => {
    const before = await kit.version();
    await kit.asAdmin('POST', ROLES, { name: 'editors' });
    expect(await kit.version()).toBe(before + 1);

    const taken = await kit.asAdmin('POST', ROLES, { name: 'editors' });
    expect(taken.statusCode).toBe(409);
    expect(await kit.version()).toBe(before + 1);
  });

  it('access: no cookie → 401; without rbac@manage → 403 even for a missing id', async () => {
    expect((await kit.anonymous('GET', ROLES)).statusCode).toBe(401);

    const denied = await kit.asMember('DELETE', `${ROLES}/${MISSING}`);
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ code: 'permission_denied' });
  });

  it.each([
    ['empty name', { name: '' }],
    ['starts with a digit', { name: '1role' }],
    ['65 characters', { name: `a${'b'.repeat(64)}` }],
    ['501-character description', { name: 'ok', description: 'x'.repeat(501) }],
    ['not a string', { name: 42 }],
  ])('400 for %s', async (_case, body) => {
    const res = await kit.asAdmin('POST', ROLES, body);

    expect(res.statusCode).toBe(400);
  });

  it('400 for a malformed id; 404 for a missing one', async () => {
    expect((await kit.asAdmin('PUT', `${ROLES}/not-a-uuid`, { name: 'x' })).statusCode).toBe(400);

    const missing = await kit.asAdmin('PUT', `${ROLES}/${MISSING}`, { name: 'x' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: 'rbac_role_not_found' });
  });

  it('409 rbac_name_taken: two parallel creates of one name → one 201, one 409', async () => {
    const results = await Promise.all([
      kit.asAdmin('POST', ROLES, { name: 'twins' }),
      kit.asAdmin('POST', ROLES, { name: 'TWINS' }),
    ]);

    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.statusCode === 409)!.json()).toMatchObject({
      code: 'rbac_name_taken',
    });
  });

  it('409 rbac_in_use: a role with users is not deleted (no cascade)', async () => {
    const { id } = (await kit.asAdmin('POST', ROLES, { name: 'staff' })).json<RoleBody>();
    await kit.asAdmin('PUT', `/admin/rbac/users/${kit.memberId}/roles`, {
      roleIds: [await roleId('user'), id],
    });

    const res = await kit.asAdmin('DELETE', `${ROLES}/${id}`);

    expect(res.json()).toMatchObject({ statusCode: 409, code: 'rbac_in_use' });
    expect((await kit.asAdmin('GET', ROLES)).json<RoleBody[]>().map((r) => r.name)).toContain(
      'staff',
    );
  });

  it('system roles (`user`, `admin`) cannot be renamed or deleted; their description can change', async () => {
    const userId = await roleId('user');
    const before = await kit.version();

    const renamed = await kit.asAdmin('PUT', `${ROLES}/${userId}`, { name: 'member' });
    expect(renamed.json()).toMatchObject({ statusCode: 409, code: 'rbac_reserved_name' });
    const deleted = await kit.asAdmin('DELETE', `${ROLES}/${await roleId('admin')}`);
    expect(deleted.json()).toMatchObject({ statusCode: 409, code: 'rbac_reserved_name' });
    expect(await kit.version()).toBe(before);

    const described = await kit.asAdmin('PUT', `${ROLES}/${userId}`, {
      name: 'user',
      description: 'Every active account',
    });
    expect(described.json()).toMatchObject({ name: 'user', description: 'Every active account' });
  });

  it('409 rbac_in_use for a role that has only a grant (no users)', async () => {
    const { id } = (await kit.asAdmin('POST', ROLES, { name: 'granted' })).json<RoleBody>();
    const permissions = (await kit.asAdmin('GET', '/admin/rbac/permissions')).json<RoleBody[]>();
    await kit.asAdmin('POST', '/admin/rbac/grants', {
      roleId: id,
      permissionId: permissions.find((p) => p.name === 'users')!.id,
    });

    const res = await kit.asAdmin('DELETE', `${ROLES}/${id}`);

    expect(res.json()).toMatchObject({ statusCode: 409, code: 'rbac_in_use' });
  });

  it('audit: a done and a rejected operation are logged with ids, without the description', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');
    const warn = jest.spyOn(Logger.prototype, 'warn');

    const created = await kit.asAdmin('POST', ROLES, {
      name: 'audited',
      description: 'secret text',
    });
    await kit.asAdmin('POST', ROLES, { name: 'audited' });

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'rbac_admin_operation',
        actorUserId: kit.adminId,
        operation: 'RbacRolesController.create',
        entityType: 'role',
        entityId: created.json<RoleBody>().id,
        policyVersion: await kit.version(),
        result: 'ok',
      }),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'rbac_admin_operation', result: 409 }),
    );
    const logged = JSON.stringify([...log.mock.calls, ...warn.mock.calls]);
    expect(logged).not.toContain('secret text');
  });
});
