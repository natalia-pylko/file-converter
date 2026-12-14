import { AuthorizationPolicy } from '@/modules/authorization/authorization-policy';

import { AdminKit, startAdminApp } from './rbac-admin-test-kit';

const GRANTS = '/admin/rbac/grants';
const MISSING = '0b6f3a52-6a0e-4a43-9d36-2a3c8f1d7e11';

interface GrantBody {
  id: string;
  roleId: string;
  permissionId: string;
  allActions: boolean;
  actions: string[];
}

describe('Admin RBAC grants (e2e)', () => {
  let kit: AdminKit;
  let userRoleId: string;
  let adminRoleId: string;
  let reportsId: string;
  let rbacId: string;

  const idByName = async (path: string, name: string): Promise<string> =>
    (await kit.asAdmin('GET', `/admin/rbac/${path}`))
      .json<{ id: string; name: string }[]>()
      .find((e) => e.name === name)!.id;
  const grants = async (): Promise<GrantBody[]> =>
    (await kit.asAdmin('GET', GRANTS)).json<GrantBody[]>();
  const memberMay = async (action: string) =>
    (await kit.app.get(AuthorizationPolicy).authorize(kit.memberId, 'reports', action)).allowed;

  beforeEach(async () => {
    kit = await startAdminApp();
    const reports = await kit.asAdmin('POST', '/admin/rbac/permissions', {
      name: 'reports',
      actions: ['read', 'export'],
    });
    reportsId = reports.json<{ id: string }>().id;
    userRoleId = await idByName('roles', 'user');
    adminRoleId = await idByName('roles', 'admin');
    rbacId = await idByName('permissions', 'rbac');
  });

  afterEach(async () => {
    await kit?.app.close();
  });

  it('create with actions → list → replace with all actions → delete', async () => {
    const created = await kit.asAdmin('POST', GRANTS, {
      roleId: userRoleId,
      permissionId: reportsId,
      actions: ['Read'],
    });
    expect(created.statusCode).toBe(201);
    const grant = created.json<GrantBody>();
    expect(grant).toMatchObject({ allActions: false, actions: ['read'] });
    expect((await grants()).find((g) => g.id === grant.id)).toMatchObject({ actions: ['read'] });
    // The member (role `user`) gets it on the next decision, no new token.
    expect(await memberMay('read')).toBe(true);
    expect(await memberMay('export')).toBe(false);

    const replaced = await kit.asAdmin('PUT', `${GRANTS}/${grant.id}`, {
      roleId: userRoleId,
      permissionId: reportsId,
    });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json()).toMatchObject({ allActions: true, actions: [] });
    expect(await memberMay('export')).toBe(true);

    expect((await kit.asAdmin('DELETE', `${GRANTS}/${grant.id}`)).statusCode).toBe(204);
    expect(await memberMay('read')).toBe(false);
  });

  it('an empty actions list also means all actions', async () => {
    const res = await kit.asAdmin('POST', GRANTS, {
      roleId: userRoleId,
      permissionId: reportsId,
      actions: [],
    });

    expect(res.json()).toMatchObject({ allActions: true, actions: [] });
  });

  it('409 rbac_grant_exists for a second grant of the same pair', async () => {
    const body = { roleId: userRoleId, permissionId: reportsId };
    await kit.asAdmin('POST', GRANTS, body);

    const res = await kit.asAdmin('POST', GRANTS, body);

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'rbac_grant_exists' });
  });

  it('400 rbac_action_not_in_permission for an action of another permission', async () => {
    const before = await kit.version();

    const res = await kit.asAdmin('POST', GRANTS, {
      roleId: userRoleId,
      permissionId: reportsId,
      actions: ['read', 'manage'],
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'rbac_action_not_in_permission' });
    expect(await kit.version()).toBe(before);
  });

  it('400 for a repeated action or a malformed id; 404 for a missing role, permission or grant', async () => {
    const bad = await kit.asAdmin('POST', GRANTS, {
      roleId: userRoleId,
      permissionId: reportsId,
      actions: ['read', 'READ'],
    });
    expect(bad.statusCode).toBe(400);
    expect(
      (await kit.asAdmin('POST', GRANTS, { roleId: 'x', permissionId: reportsId })).statusCode,
    ).toBe(400);

    const noRole = await kit.asAdmin('POST', GRANTS, { roleId: MISSING, permissionId: reportsId });
    expect(noRole.json()).toMatchObject({ statusCode: 404, code: 'rbac_role_not_found' });
    const noPermission = await kit.asAdmin('POST', GRANTS, {
      roleId: userRoleId,
      permissionId: MISSING,
    });
    expect(noPermission.json()).toMatchObject({
      statusCode: 404,
      code: 'rbac_permission_not_found',
    });
    const noGrant = await kit.asAdmin('DELETE', `${GRANTS}/${MISSING}`);
    expect(noGrant.json()).toMatchObject({ statusCode: 404, code: 'rbac_grant_not_found' });
  });

  it('the last rbac@manage grant cannot be deleted or moved → 409 rbac_last_manager', async () => {
    const adminRbac = (await grants()).find(
      (g) => g.roleId === adminRoleId && g.permissionId === rbacId,
    )!;
    const before = await kit.version();

    const deleted = await kit.asAdmin('DELETE', `${GRANTS}/${adminRbac.id}`);
    expect(deleted.statusCode).toBe(409);
    expect(deleted.json()).toMatchObject({ code: 'rbac_last_manager' });

    const moved = await kit.asAdmin('PUT', `${GRANTS}/${adminRbac.id}`, {
      roleId: userRoleId,
      permissionId: reportsId,
    });
    expect(moved.json()).toMatchObject({ statusCode: 409, code: 'rbac_last_manager' });
    expect(await kit.version()).toBe(before);
    expect((await grants()).find((g) => g.id === adminRbac.id)).toMatchObject({ allActions: true });
  });

  it('narrowing the last rbac@manage grant to a list without `manage` → 409, nothing changes', async () => {
    await kit.asAdmin('PUT', `/admin/rbac/permissions/${rbacId}`, {
      name: 'rbac',
      actions: ['manage', 'audit'],
    });
    const adminRbac = (await grants()).find(
      (g) => g.roleId === adminRoleId && g.permissionId === rbacId,
    )!;
    const before = await kit.version();

    const res = await kit.asAdmin('PUT', `${GRANTS}/${adminRbac.id}`, {
      roleId: adminRoleId,
      permissionId: rbacId,
      actions: ['audit'],
    });

    expect(res.json()).toMatchObject({ statusCode: 409, code: 'rbac_last_manager' });
    expect(await kit.version()).toBe(before);
    expect((await grants()).find((g) => g.id === adminRbac.id)).toMatchObject({ allActions: true });
  });

  it('replace to another permission with its own actions: old action rows go, rights follow', async () => {
    const docs = await kit.asAdmin('POST', '/admin/rbac/permissions', {
      name: 'docs',
      actions: ['view'],
    });
    const docsId = docs.json<{ id: string }>().id;
    const grant = (
      await kit.asAdmin('POST', GRANTS, {
        roleId: userRoleId,
        permissionId: reportsId,
        actions: ['read'],
      })
    ).json<GrantBody & { updatedAt: string }>();
    const before = await kit.version();

    const res = await kit.asAdmin('PUT', `${GRANTS}/${grant.id}`, {
      roleId: userRoleId,
      permissionId: docsId,
      actions: ['view'],
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      permissionId: docsId,
      allActions: false,
      actions: ['view'],
    });
    expect(new Date(res.json<{ updatedAt: string }>().updatedAt).getTime()).toBeGreaterThan(
      new Date(grant.updatedAt).getTime(),
    );
    expect(await kit.version()).toBe(before + 1);
    // The snapshot still loads (no foreign action rows) and decides by the new grant.
    const policy = kit.app.get(AuthorizationPolicy);
    expect((await policy.authorize(kit.memberId, 'docs', 'view')).allowed).toBe(true);
    expect(await memberMay('read')).toBe(false);
  });

  it('replace from all actions to a list; replace into an existing pair → 409 rbac_grant_exists', async () => {
    const all = (
      await kit.asAdmin('POST', GRANTS, { roleId: userRoleId, permissionId: reportsId })
    ).json<GrantBody>();
    const narrowed = await kit.asAdmin('PUT', `${GRANTS}/${all.id}`, {
      roleId: userRoleId,
      permissionId: reportsId,
      actions: ['export'],
    });
    expect(narrowed.json()).toMatchObject({ allActions: false, actions: ['export'] });
    expect(await memberMay('read')).toBe(false);

    const other = (
      await kit.asAdmin('POST', GRANTS, { roleId: adminRoleId, permissionId: reportsId })
    ).json<GrantBody>();
    const clash = await kit.asAdmin('PUT', `${GRANTS}/${other.id}`, {
      roleId: userRoleId,
      permissionId: reportsId,
    });
    expect(clash.json()).toMatchObject({ statusCode: 409, code: 'rbac_grant_exists' });
  });

  it('`actions: null` is a malformed body → 400 (only a missing key means all)', async () => {
    const res = await kit.asAdmin('POST', GRANTS, {
      roleId: userRoleId,
      permissionId: reportsId,
      actions: null,
    });

    expect(res.statusCode).toBe(400);
  });

  it('403 without rbac@manage, even for a missing grant', async () => {
    expect((await kit.asMember('DELETE', `${GRANTS}/${MISSING}`)).statusCode).toBe(403);
  });
});
