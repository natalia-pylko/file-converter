import { expect, test } from '@playwright/test';

import { login, newClient } from '../support/api';
import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * USERS-001: a user reads their own profile; someone else's profile is closed to them, and an id
 * that does not exist gets the same answer. Needs the migration with the profile columns.
 * side_effects: creates two `scn-*` users in the dev DB. parallel_safe: true.
 */
test('USERS-001: own profile 200 with seven fields, foreign 403 (also for a missing id), no session 401', async ({
  playwright,
}) => {
  const first = await newClient(playwright);
  const second = await newClient(playwright);
  const anonymous = await newClient(playwright);

  try {
    const me = newScenarioUser();
    const other = newScenarioUser();
    const { id: myId } = await registerAndActivate(first, me);
    const { id: otherId } = await registerAndActivate(second, other);
    await login(first, me);

    await test.step('own profile: seven fields, email as registered, no photo yet', async () => {
      const res = await first.get(`/users/${myId}`);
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
      expect(body).toMatchObject({ id: myId, email: me.email, status: 'active', photoUrl: null });
    });

    await test.step('someone else’s profile needs users@read_any: 403, same for a missing id', async () => {
      const foreign = await first.get(`/users/${otherId}`);
      const missing = await first.get('/users/00000000-0000-4000-8000-000000000000');
      expect(foreign.status()).toBe(403);
      expect(missing.status()).toBe(403);
      expect(await missing.json()).toEqual(await foreign.json());
    });

    await test.step('a user with no photo has no photo to fetch', async () => {
      expect((await first.get(`/users/${myId}/photo`)).status()).toBe(404);
    });

    await test.step('without a session: 401', async () => {
      expect((await anonymous.get(`/users/${myId}`)).status()).toBe(401);
    });
  } finally {
    await first.dispose();
    await second.dispose();
    await anonymous.dispose();
  }
});
