import { expect, test } from '@playwright/test';

import { login, loginAsAdmin, newClient } from '../support/api';
import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * USERS-003: a user renames themself but cannot change their own email; an admin (users@update_any)
 * renames them, blocks them (their session stops at once) and unblocks them. Needs the admin from
 * SCENARIO_ADMIN_* (holds rbac@manage, so blocking another user is allowed).
 * side_effects: creates one `scn-*` user in the dev DB and leaves it active. parallel_safe: true.
 */
test('USERS-003: self rename, own email refused, admin renames, blocks and unblocks', async ({
  playwright,
}) => {
  const admin = await newClient(playwright);
  const member = await newClient(playwright);

  try {
    await loginAsAdmin(admin);
    const user = newScenarioUser();
    const { id: memberId } = await registerAndActivate(member, user);
    await login(member, user);

    await test.step('the user renames themself: 200 with the new name', async () => {
      const res = await member.patch(`/users/${memberId}`, { data: { displayName: '  Ada ' } });
      expect(res.status()).toBe(200);
      expect(await res.json()).toMatchObject({ id: memberId, displayName: 'Ada' });
    });

    await test.step('the user cannot change their own email by PATCH: 403', async () => {
      const res = await member.patch(`/users/${memberId}`, { data: { email: 'x@example.com' } });
      expect(res.status()).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'permission_denied' });
    });

    await test.step('an unknown field is 400, not a silent 200', async () => {
      const res = await member.patch(`/users/${memberId}`, { data: { displayname: 'typo' } });
      expect(res.status()).toBe(400);
    });

    await test.step('the admin renames and blocks the user; the user is out at once', async () => {
      const res = await admin.patch(`/users/${memberId}`, {
        data: { displayName: 'Grace', status: 'blocked' },
      });
      expect(res.status()).toBe(200);
      expect(await res.json()).toMatchObject({ displayName: 'Grace', status: 'blocked' });
      expect((await member.get(`/users/${memberId}`)).status()).toBe(401);
    });

    await test.step('the admin unblocks; the same session works again', async () => {
      const res = await admin.patch(`/users/${memberId}`, { data: { status: 'active' } });
      expect(res.status()).toBe(200);
      expect((await member.get(`/users/${memberId}`)).status()).toBe(200);
    });
  } finally {
    await admin.dispose();
    await member.dispose();
  }
});
