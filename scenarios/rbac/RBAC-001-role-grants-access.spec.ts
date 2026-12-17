import { randomBytes } from 'node:crypto';

import { APIRequestContext, expect, test } from '@playwright/test';

import { login, loginAsAdmin, newClient } from '../support/api';
import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * RBAC-001: an admin gives a new user a role with `rbac@manage`; the user's access changes at once
 * (same cookies, no new login) and disappears when the role is taken away.
 * side_effects: creates one `scn-*` user, one `scn-role-*` role and its grant; removes role and grant at the end.
 * parallel_safe: true (unique names).
 */
test('RBAC-001: a granted role opens /admin/rbac, removing it closes it again', async ({
  playwright,
}) => {
  const admin = await newClient(playwright);
  const user = await newClient(playwright);
  const created: {
    roleId?: string;
    grantId?: string;
    userId?: string;
    originalRoleIds?: string[];
  } = {};

  const rolesStatus = async (client: APIRequestContext): Promise<number> =>
    (await client.get('/admin/rbac/roles')).status();

  try {
    await loginAsAdmin(admin);

    const scenarioUser = newScenarioUser();
    await test.step('a new user registers and logs in', async () => {
      created.userId = (await registerAndActivate(user, scenarioUser)).id;
      await login(user, scenarioUser);
    });

    await test.step('with only the default user role: 403 (logged in, but no rbac@manage)', async () => {
      expect(await rolesStatus(user)).toBe(403);
    });

    await test.step('admin creates a role and grants it rbac@manage', async () => {
      const permissions = (await (await admin.get('/admin/rbac/permissions')).json()) as {
        id: string;
        name: string;
      }[];
      const rbac = permissions.find((p) => p.name === 'rbac');
      expect(rbac, 'permission "rbac" exists').toBeDefined();

      const role = await admin.post('/admin/rbac/roles', {
        data: { name: `scn-role-${randomBytes(5).toString('hex')}` },
      });
      expect(role.status(), 'create role').toBe(201);
      created.roleId = ((await role.json()) as { id: string }).id;

      const grant = await admin.post('/admin/rbac/grants', {
        data: { roleId: created.roleId, permissionId: rbac!.id, actions: ['manage'] },
      });
      expect(grant.status(), 'create grant').toBe(201);
      created.grantId = ((await grant.json()) as { id: string }).id;
    });

    await test.step('admin assigns the role: the same session now gets 200', async () => {
      const current = await admin.get(`/admin/rbac/users/${created.userId}/roles`);
      created.originalRoleIds = ((await current.json()) as { roleIds: string[] }).roleIds;

      const assigned = await admin.put(`/admin/rbac/users/${created.userId}/roles`, {
        data: { roleIds: [...created.originalRoleIds, created.roleId] },
      });
      expect(assigned.status(), 'assign role').toBe(200);
      expect(await rolesStatus(user)).toBe(200);
    });

    await test.step('admin removes the extra role: back to only user, 403 again, no new login', async () => {
      const restored = await admin.put(`/admin/rbac/users/${created.userId}/roles`, {
        data: { roleIds: created.originalRoleIds },
      });
      expect(restored.status(), 'restore roles').toBe(200);
      expect(await rolesStatus(user)).toBe(403);
    });
  } finally {
    // The grant first, then the role: the role is referenced by the grant (ON DELETE RESTRICT).
    if (created.userId && created.originalRoleIds) {
      await admin.put(`/admin/rbac/users/${created.userId}/roles`, {
        data: { roleIds: created.originalRoleIds },
      });
    }
    if (created.grantId) {
      await admin.delete(`/admin/rbac/grants/${created.grantId}`);
    }
    if (created.roleId) {
      await admin.delete(`/admin/rbac/roles/${created.roleId}`);
    }
    await admin.dispose();
    await user.dispose();
  }
});
