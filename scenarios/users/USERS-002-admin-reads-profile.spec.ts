import { expect, test } from '@playwright/test';

import { login, loginAsAdmin, newClient } from '../support/api';
import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * USERS-002: an admin (users@read_any) reads someone else's profile; a missing id is 404 for the admin
 * (the same id is 403 for an ordinary user, see USERS-001). Needs the admin from SCENARIO_ADMIN_* and
 * the migration with the profile columns.
 * side_effects: creates one `scn-*` user in the dev DB. parallel_safe: true.
 */
test('USERS-002: admin reads a foreign profile (200), a missing id is 404, no photo is 404', async ({
  playwright,
}) => {
  const admin = await newClient(playwright);
  const member = await newClient(playwright);

  try {
    await loginAsAdmin(admin);
    const user = newScenarioUser();
    const { id: memberId } = await registerAndActivate(member, user);
    await login(member, user);
    const missingId = '00000000-0000-4000-8000-000000000000';

    await test.step('someone else’s profile: the same seven fields as for the owner', async () => {
      const res = await admin.get(`/users/${memberId}`);
      expect(res.status()).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual([
        'createdAt',
        'displayName',
        'email',
        'id',
        'photoUrl',
        'status',
        'updatedAt',
      ]);
      expect(body).toMatchObject({ id: memberId, status: 'active', photoUrl: null });
    });

    await test.step('a missing id is 404 (the admin is allowed to look)', async () => {
      const res = await admin.get(`/users/${missingId}`);
      expect(res.status()).toBe(404);
      expect(await res.json()).toMatchObject({ code: 'user_not_found' });
    });

    await test.step('the same missing id is 403 for an ordinary user: no way to probe ids', async () => {
      expect((await member.get(`/users/${missingId}`)).status()).toBe(403);
    });

    await test.step('a user without a photo has nothing to fetch, also for the admin', async () => {
      expect((await admin.get(`/users/${memberId}/photo`)).status()).toBe(404);
    });
  } finally {
    await admin.dispose();
    await member.dispose();
  }
});
