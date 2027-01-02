import { DataSource } from 'typeorm';

import { AuthorizationPolicy } from '@/core/access/authorization-policy';

import { insertUser, roleNamesOf } from '../rbac-test-kit';
import { AdminKit, startAdminApp } from './rbac-admin-test-kit';

const MISSING = '0b6f3a52-6a0e-4a43-9d36-2a3c8f1d7e11';

describe('Admin RBAC user roles (e2e)', () => {
  let kit: AdminKit;
  let userRoleId: string;
  let adminRoleId: string;

  const url = (userId: string) => `/admin/rbac/users/${userId}/roles`;
  const mayManage = async (userId: string) =>
    (await kit.app.get(AuthorizationPolicy).authorize(userId, 'rbac', 'manage')).allowed;

  beforeEach(async () => {
    kit = await startAdminApp();
    const roles = (await kit.asAdmin('GET', '/admin/rbac/roles')).json<
      { id: string; name: string }[]
    >();
    userRoleId = roles.find((r) => r.name === 'user')!.id;
    adminRoleId = roles.find((r) => r.name === 'admin')!.id;
  });

  afterEach(async () => {
    await kit?.app.close();
  });

  it('GET returns only the user id and sorted role ids (no profile fields)', async () => {
    const res = await kit.asAdmin('GET', url(kit.adminId));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      userId: kit.adminId,
      roleIds: [adminRoleId, userRoleId].sort(),
    });
    expect(res.body).not.toContain('@example.com');
  });

  it('PUT replaces the list; the user’s next request follows it without a new token', async () => {
    const granted = await kit.asAdmin('PUT', url(kit.memberId), {
      roleIds: [userRoleId, adminRoleId],
    });
    expect(granted.statusCode).toBe(200);
    expect((await kit.asMember('GET', '/admin/rbac/roles')).statusCode).toBe(200);

    const cleared = await kit.asAdmin('PUT', url(kit.memberId), { roleIds: [] });
    expect(cleared.json()).toEqual({ userId: kit.memberId, roleIds: [] });
    expect((await kit.asMember('GET', '/admin/rbac/roles')).statusCode).toBe(403);
  });

  it('400 for a repeated or malformed role id; 404 for a missing user or role', async () => {
    expect(
      (await kit.asAdmin('PUT', url(kit.memberId), { roleIds: [userRoleId, userRoleId] }))
        .statusCode,
    ).toBe(400);
    expect((await kit.asAdmin('PUT', url(kit.memberId), { roleIds: ['x'] })).statusCode).toBe(400);
    expect((await kit.asAdmin('GET', url('not-a-uuid'))).statusCode).toBe(400);

    expect((await kit.asAdmin('PUT', url(kit.memberId), {})).statusCode).toBe(400);
    expect((await kit.asAdmin('PUT', url(kit.memberId), { roleIds: null })).statusCode).toBe(400);
    const tooMany = Array.from(
      { length: 101 },
      (_, i) => `0b6f3a52-6a0e-4a43-9d36-${String(i).padStart(12, '0')}`,
    );
    expect((await kit.asAdmin('PUT', url(kit.memberId), { roleIds: tooMany })).statusCode).toBe(
      400,
    );
    expect((await kit.asAdmin('GET', url(MISSING))).json()).toMatchObject({
      statusCode: 404,
      code: 'user_not_found',
    });

    const noUser = await kit.asAdmin('PUT', url(MISSING), { roleIds: [] });
    expect(noUser.json()).toMatchObject({ statusCode: 404, code: 'user_not_found' });
    const noRole = await kit.asAdmin('PUT', url(kit.memberId), { roleIds: [MISSING] });
    expect(noRole.json()).toMatchObject({ statusCode: 404, code: 'rbac_role_not_found' });
  });

  it('a successful PUT bumps the version once; a pending user may be given roles too', async () => {
    const pendingId = await insertUser(kit.app, 'rbac-pending@example.com', 'pending');
    const before = await kit.version();

    const res = await kit.asAdmin('PUT', url(pendingId), { roleIds: [userRoleId] });

    expect(res.json()).toEqual({ userId: pendingId, roleIds: [userRoleId] });
    expect(await kit.version()).toBe(before + 1);
  });

  it.each(['deleting', 'deleted'] as const)(
    'a %s user gets no roles, also with [] → 409 rbac_user_deleted, version unchanged',
    async (status) => {
      const id = await insertUser(kit.app, `rbac-${status}@example.com`, status);
      const before = await kit.version();

      for (const roleIds of [[userRoleId], []]) {
        const res = await kit.asAdmin('PUT', url(id), { roleIds });
        expect(res.json()).toMatchObject({ statusCode: 409, code: 'rbac_user_deleted' });
      }

      expect(await kit.version()).toBe(before);
      const read = await kit.asAdmin('GET', url(id));
      expect(read.statusCode).toBe(200);
      expect(read.json()).toEqual({ userId: id, roleIds: [] });
    },
  );

  it('a rejected [] keeps the roles a deleting user already has', async () => {
    const id = await insertUser(kit.app, 'rbac-linked@example.com', 'deleting');
    await kit.app
      .get(DataSource)
      .query(`INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2)`, [id, userRoleId]);

    const res = await kit.asAdmin('PUT', url(id), { roleIds: [] });

    expect(res.statusCode).toBe(409);
    expect(await roleNamesOf(kit.app, id)).toEqual(['user']);
  });

  it('a blocked user may be given roles', async () => {
    const id = await insertUser(kit.app, 'rbac-blocked@example.com', 'blocked');
    const before = await kit.version();

    const res = await kit.asAdmin('PUT', url(id), { roleIds: [userRoleId] });

    expect(res.statusCode).toBe(200);
    expect(await kit.version()).toBe(before + 1);
  });

  it('the last administrator cannot drop `admin` → 409 rbac_last_manager, version unchanged', async () => {
    const before = await kit.version();

    const res = await kit.asAdmin('PUT', url(kit.adminId), { roleIds: [userRoleId] });

    expect(res.json()).toMatchObject({ statusCode: 409, code: 'rbac_last_manager' });
    expect(await kit.version()).toBe(before);
    expect(await mayManage(kit.adminId)).toBe(true);
  });

  it('two administrators removing each other in parallel: one wins, one manager stays', async () => {
    await kit.asAdmin('PUT', url(kit.memberId), { roleIds: [userRoleId, adminRoleId] });

    const results = await Promise.all([
      kit.asAdmin('PUT', url(kit.memberId), { roleIds: [userRoleId] }),
      kit.asMember('PUT', url(kit.adminId), { roleIds: [userRoleId] }),
    ]);

    // The loser waited for the version-row lock, then hit the invariant (409),
    // or arrived after the commit and lost the right itself (403).
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes[0]).toBe(200);
    expect([403, 409]).toContain(codes[1]);
    const managers = [await mayManage(kit.adminId), await mayManage(kit.memberId)];
    expect(managers.filter(Boolean)).toHaveLength(1);
  });

  it('403 without rbac@manage, even for a missing user', async () => {
    expect((await kit.asMember('GET', url(MISSING))).statusCode).toBe(403);
  });
});
