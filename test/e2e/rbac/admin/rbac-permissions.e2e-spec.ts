import { AuthorizationPolicy } from '@/core/access/authorization-policy';

import { grant } from '../rbac-test-kit';
import { AdminKit, startAdminApp } from './rbac-admin-test-kit';

const PERMISSIONS = '/admin/rbac/permissions';

interface PermissionBody {
  id: string;
  name: string;
  description: string | null;
  actions: string[];
}

describe('Admin RBAC permissions (e2e)', () => {
  let kit: AdminKit;

  const create = (body: object) => kit.asAdmin('POST', PERMISSIONS, body);
  const idOf = async (name: string): Promise<string> =>
    (await kit.asAdmin('GET', PERMISSIONS)).json<PermissionBody[]>().find((p) => p.name === name)!
      .id;
  const allowed = async (action: string) =>
    (await kit.app.get(AuthorizationPolicy).authorize(kit.memberId, 'reports', action)).allowed;

  beforeEach(async () => {
    kit = await startAdminApp();
  });

  afterEach(async () => {
    await kit?.app.close();
  });

  it('create → list → replace → delete; actions normalized and sorted', async () => {
    const created = await create({ name: 'Reports', actions: [' Read', 'export'] });
    expect(created.statusCode).toBe(201);
    const permission = created.json<PermissionBody>();
    expect(permission).toMatchObject({
      name: 'reports',
      description: null,
      actions: ['export', 'read'],
    });

    const list = (await kit.asAdmin('GET', PERMISSIONS)).json<PermissionBody[]>();
    expect(list.map((p) => `${p.name}: ${p.actions.join(',')}`)).toEqual([
      'rbac: manage',
      'reports: export,read',
      'transformations: convert,download,download_any,history,history_any',
      'users: delete,delete_any,list,read,read_any,update,update_any',
    ]);

    const replaced = await kit.asAdmin('PUT', `${PERMISSIONS}/${permission.id}`, {
      name: 'reports',
      description: 'Monthly',
      actions: ['read', 'print'],
    });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json()).toMatchObject({ description: 'Monthly', actions: ['print', 'read'] });

    expect((await kit.asAdmin('DELETE', `${PERMISSIONS}/${permission.id}`)).statusCode).toBe(204);
  });

  it.each([
    ['no actions', { name: 'p', actions: [] }],
    ['a repeat after normalization', { name: 'p', actions: ['Read', 'read'] }],
    ['65 actions', { name: 'p', actions: Array.from({ length: 65 }, (_, i) => `a${i}`) }],
    ['a bad action name', { name: 'p', actions: ['read all'] }],
    ['actions missing', { name: 'p' }],
  ])('400 for %s', async (_case, body) => {
    expect((await create(body)).statusCode).toBe(400);
  });

  it('409 rbac_name_taken for a duplicate name; the version is unchanged', async () => {
    await create({ name: 'reports', actions: ['read'] });
    const before = await kit.version();

    const res = await create({ name: 'REPORTS', actions: ['read'] });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'rbac_name_taken' });
    expect(await kit.version()).toBe(before);
  });

  it('removing an action listed in a grant → 409 rbac_action_in_use; nothing changes', async () => {
    const { id } = (await create({ name: 'reports', actions: ['read', 'export'] })).json<{
      id: string;
    }>();
    await grant(kit.app, 'user', 'reports', ['export']);

    const res = await kit.asAdmin('PUT', `${PERMISSIONS}/${id}`, {
      name: 'renamed',
      actions: ['read'],
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'rbac_action_in_use' });
    // Rolled back: the rename did not stay either.
    expect(await idOf('reports')).toBe(id);
  });

  it('all-actions grants lose a removed action and gain a new one; explicit lists do not', async () => {
    const { id } = (await create({ name: 'reports', actions: ['read', 'export'] })).json<{
      id: string;
    }>();
    await grant(kit.app, 'user', 'reports', 'all');
    expect(await allowed('export')).toBe(true);

    const res = await kit.asAdmin('PUT', `${PERMISSIONS}/${id}`, {
      name: 'reports',
      actions: ['read', 'print'],
    });

    expect(res.statusCode).toBe(200);
    expect(await allowed('print')).toBe(true);

    await grant(kit.app, 'user', 'reports', ['read']);
    await kit.asAdmin('PUT', `${PERMISSIONS}/${id}`, {
      name: 'reports',
      actions: ['read', 'print', 'share'],
    });
    expect(await allowed('share')).toBe(false);
  });

  it('a permission with a grant is not deleted → 409 rbac_in_use (all-actions and explicit)', async () => {
    for (const [name, actions] of [
      ['all-grant', 'all'],
      ['list-grant', ['read']],
    ] as const) {
      const { id } = (await create({ name, actions: ['read'] })).json<{ id: string }>();
      await grant(kit.app, 'user', name, actions === 'all' ? 'all' : [...actions]);

      const res = await kit.asAdmin('DELETE', `${PERMISSIONS}/${id}`);

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'rbac_in_use' });
      expect(await idOf(name)).toBe(id);
    }
  });

  it('system permissions (`rbac`, `users`) cannot be renamed or deleted → 409 rbac_reserved_name', async () => {
    const before = await kit.version();

    const res = await kit.asAdmin('PUT', `${PERMISSIONS}/${await idOf('rbac')}`, {
      name: 'rbac2',
      actions: ['manage'],
    });

    expect(res.json()).toMatchObject({ statusCode: 409, code: 'rbac_reserved_name' });
    const usersId = await idOf('users');
    const renamed = await kit.asAdmin('PUT', `${PERMISSIONS}/${usersId}`, {
      name: 'accounts',
      actions: ['read'],
    });
    expect(renamed.json()).toMatchObject({ statusCode: 409, code: 'rbac_reserved_name' });
    const deleted = await kit.asAdmin('DELETE', `${PERMISSIONS}/${usersId}`);
    expect(deleted.json()).toMatchObject({ statusCode: 409, code: 'rbac_reserved_name' });
    expect(await kit.version()).toBe(before);
  });

  it('the module permission `transformations` is reserved too', async () => {
    const url = `${PERMISSIONS}/${await idOf('transformations')}`;

    const renamed = await kit.asAdmin('PUT', url, { name: 'conversions', actions: ['convert'] });
    const deleted = await kit.asAdmin('DELETE', url);

    expect(renamed.json()).toMatchObject({ statusCode: 409, code: 'rbac_reserved_name' });
    expect(deleted.json()).toMatchObject({ statusCode: 409, code: 'rbac_reserved_name' });
  });

  it('removing `manage` from `rbac` while admin holds all its actions → 200, admin still manages', async () => {
    const res = await kit.asAdmin('PUT', `${PERMISSIONS}/${await idOf('rbac')}`, {
      name: 'rbac',
      actions: ['audit'],
    });

    expect(res.statusCode).toBe(200);
    expect(
      (await kit.app.get(AuthorizationPolicy).authorize(kit.adminId, 'rbac', 'manage')).allowed,
    ).toBe(true);
  });

  it('a PUT that changes only the actions moves updatedAt', async () => {
    const created = (await create({ name: 'reports', actions: ['read'] })).json<{
      id: string;
      updatedAt: string;
    }>();

    const replaced = await kit.asAdmin('PUT', `${PERMISSIONS}/${created.id}`, {
      name: 'reports',
      actions: ['read', 'export'],
    });

    expect(new Date(replaced.json<{ updatedAt: string }>().updatedAt).getTime()).toBeGreaterThan(
      new Date(created.updatedAt).getTime(),
    );
  });

  it('404 for a missing permission; 403 without rbac@manage', async () => {
    const missing = '0b6f3a52-6a0e-4a43-9d36-2a3c8f1d7e11';
    const res = await kit.asAdmin('DELETE', `${PERMISSIONS}/${missing}`);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'rbac_permission_not_found' });

    expect((await kit.asMember('GET', PERMISSIONS)).statusCode).toBe(403);
  });
});
