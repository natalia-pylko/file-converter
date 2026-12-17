import { expect, test } from '@playwright/test';

import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * AUTH-001: a new user registers, confirms the email from a real letter, logs in, refreshes, logs out.
 * side_effects: creates one `scn-*` user in the dev DB and sends one letter. parallel_safe: true.
 */
test('AUTH-001: register → confirm by letter → login → refresh → logout', async ({ request }) => {
  const user = newScenarioUser();

  await test.step('register and confirm from the Mailpit letter', async () => {
    const { usedLetter } = await registerAndActivate(request, user);
    // Without confirmation the scenario would pass without checking SMTP: set REGISTRATION_CONFIRMATION_ENABLED=true.
    expect(usedLetter, 'registration confirmation is on').toBe(true);
  });

  await test.step('login sets two HttpOnly cookies', async () => {
    const login = await request.post('/auth/login', { data: user });
    expect(login.status()).toBe(204);

    const { cookies } = await request.storageState();
    const access = cookies.find((c) => c.name === 'access_token');
    const refresh = cookies.find((c) => c.name === 'refresh_token');
    expect(access?.httpOnly).toBe(true);
    expect(refresh?.httpOnly).toBe(true);
    expect(refresh?.path).toBe('/auth/refresh');
  });

  await test.step('refresh issues a new pair', async () => {
    const refresh = await request.post('/auth/refresh');
    expect(refresh.status()).toBe(204);
  });

  await test.step('logout clears the session', async () => {
    const logout = await request.post('/auth/logout');
    expect(logout.status()).toBe(204);

    const { cookies } = await request.storageState();
    expect(cookies.find((c) => c.name === 'access_token')).toBeUndefined();
  });
});
