import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { login, loginAsAdmin, newClient } from '../support/api';
import { MAILPIT_URL } from '../support/env';
import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * USERS-006: an admin (users@delete_any) deletes a user; the user is out at once, the receipt shows
 * the job until the deletion worker finishes, then the old email registers as a new account.
 * Needs the deletion worker on (DELETION_WORKER_ENABLED, default true) and the admin from
 * SCENARIO_ADMIN_*. side_effects: leaves one anonymized user and one new `scn-*` user in the dev DB.
 * parallel_safe: true.
 */
test('USERS-006: admin deletes a user; status by receipt; the email is free again', async ({
  playwright,
}) => {
  // The worker takes the job on its next tick (10 s by default).
  test.setTimeout(90_000);
  const admin = await newClient(playwright);
  const member = await newClient(playwright);
  const anonymous = await newClient(playwright);

  try {
    await loginAsAdmin(admin);
    const user = newScenarioUser();
    const { id: memberId } = await registerAndActivate(member, user);
    await login(member, user);
    const receipt = randomBytes(16).toString('hex');
    const statusUrl = `/users/${memberId}/deletion-status`;
    const readStatus = async () => {
      const res = await anonymous.get(statusUrl, { headers: { 'Deletion-Receipt': receipt } });
      expect(res.status()).toBe(200);
      return (await res.json()) as { jobId: string; status: string; finishedAt: string | null };
    };

    await test.step('the admin deletes the user: 202 with the job', async () => {
      const res = await admin.delete(`/users/${memberId}`, {
        headers: { 'Idempotency-Key': receipt },
      });
      expect(res.status()).toBe(202);
      expect(await res.json()).toEqual({ jobId: receipt, status: 'queued', statusUrl });
    });

    await test.step('the user is out at once: no session, no refresh, no login', async () => {
      expect((await member.get(`/users/${memberId}`)).status()).toBe(401);
      expect((await member.post('/auth/refresh')).status()).toBe(401);
      expect((await member.post('/auth/login', { data: user })).status()).toBe(401);
    });

    await test.step('the receipt reads the status without a session', async () => {
      expect((await readStatus()).jobId).toBe(receipt);
    });

    await test.step('the worker finishes the job: succeeded, the profile is anonymized', async () => {
      await expect
        .poll(async () => (await readStatus()).status, { timeout: 60_000, intervals: [2_000] })
        .toBe('succeeded');
      expect((await readStatus()).finishedAt).not.toBeNull();

      const profile = await (await admin.get(`/users/${memberId}`)).json();
      expect(profile).toMatchObject({ status: 'deleted', displayName: null, photoUrl: null });
      expect(profile.email).toMatch(/^deleted\.[0-9a-f]{32}@example\.invalid$/);
    });

    await test.step('the old email registers again as a new account', async () => {
      // The first confirmation letter must not be read instead of the new one.
      const query = encodeURIComponent(`to:"${user.email}"`);
      await fetch(`${MAILPIT_URL}/api/v1/search?query=${query}`, { method: 'DELETE' });

      const { id: newId } = await registerAndActivate(anonymous, user);
      expect(newId).not.toBe(memberId);
      await login(anonymous, user);
      expect((await (await anonymous.get(`/users/${newId}`)).json()).status).toBe('active');
    });
  } finally {
    await admin.dispose();
    await member.dispose();
    await anonymous.dispose();
  }
});
