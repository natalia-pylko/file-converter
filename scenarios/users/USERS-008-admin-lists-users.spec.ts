import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { login, loginAsAdmin, newClient } from '../support/api';
import { newScenarioUser, registerAndActivate, SCENARIO_EMAIL_PREFIX } from '../support/users';

interface Page {
  items: Record<string, unknown>[];
  nextCursor: string | null;
}

/**
 * USERS-008: an admin (users@list) finds two users by the beginning of the email and reads them page by
 * page; the cursor fits only its own query; an ordinary user gets 403 even with a valid cursor.
 * Needs the admin from SCENARIO_ADMIN_* and USER_LIST_CURSOR_* in .env.
 * side_effects: creates two `scn-list-*` users in the dev DB. parallel_safe: true.
 */
test('USERS-008: admin walks through the user list', async ({ playwright }) => {
  const admin = await newClient(playwright);
  const member = await newClient(playwright);
  const prefix = `${SCENARIO_EMAIL_PREFIX}list-${randomBytes(6).toString('hex')}`;
  const users = ['a', 'b'].map((name) => ({
    ...newScenarioUser(),
    email: `${prefix}-${name}@example.com`,
  }));
  const params = { searchBy: 'email', q: prefix, limit: '1', order: 'asc' };

  try {
    await loginAsAdmin(admin);
    for (const user of users) await registerAndActivate(member, user);

    const first = await test.step('first page: one user of two, seven fields', async () => {
      const res = await admin.get('/admin/users', { params });
      expect(res.status()).toBe(200);
      const page = (await res.json()) as Page;
      expect(page.items.map((item) => item.email)).toEqual([users[0].email]);
      expect(Object.keys(page.items[0]).sort()).toEqual([
        'createdAt',
        'displayName',
        'email',
        'id',
        'photoUrl',
        'status',
        'updatedAt',
      ]);
      expect(page.nextCursor).not.toBeNull();
      return page;
    });
    const cursor = String(first.nextCursor);

    await test.step('second page by the cursor: the other user, the list is over', async () => {
      const res = await admin.get('/admin/users', { params: { ...params, cursor } });
      expect(res.status()).toBe(200);
      const page = (await res.json()) as Page;
      expect(page.items.map((item) => item.email)).toEqual([users[1].email]);
      expect(page.nextCursor).toBeNull();
    });

    await test.step('the same cursor with another order: 400 invalid_cursor', async () => {
      const res = await admin.get('/admin/users', { params: { ...params, order: 'desc', cursor } });
      expect(res.status()).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'invalid_cursor' });
    });

    await test.step('an ordinary user: 403, the cursor of the admin does not help', async () => {
      await login(member, users[0]);
      const res = await member.get('/admin/users', { params: { ...params, cursor } });
      expect(res.status()).toBe(403);
    });
  } finally {
    await admin.dispose();
    await member.dispose();
  }
});
