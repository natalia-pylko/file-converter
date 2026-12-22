import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { login, newClient } from '../support/api';
import { MAILPIT_URL } from '../support/env';
import { extractIdToken, extractOtp, waitForLetterText } from '../support/mailpit';
import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * USERS-007: a user deletes their own account with the code or link from a letter (per
 * DELETION_CONFIRMATION_METHOD); the session ends at once, a repeat of the confirm without it
 * returns the same job, the receipt shows the job until the worker finishes.
 * Needs the deletion worker on (DELETION_WORKER_ENABLED, default true).
 * side_effects: leaves one anonymized user in the dev DB. parallel_safe: true.
 */
test('USERS-007: self deletion confirmed from the letter', async ({ playwright }) => {
  // The worker takes the job on its next tick (10 s by default).
  test.setTimeout(90_000);
  const member = await newClient(playwright);
  const anonymous = await newClient(playwright);

  try {
    const user = newScenarioUser();
    const { id } = await registerAndActivate(member, user);
    await login(member, user);
    const key = randomBytes(16).toString('hex');
    const headers = { 'Idempotency-Key': key };
    const statusUrl = `/users/${id}/deletion-status`;
    // An older letter must not be read instead of the deletion one.
    const query = encodeURIComponent(`to:"${user.email}"`);
    await fetch(`${MAILPIT_URL}/api/v1/search?query=${query}`, { method: 'DELETE' });

    await test.step('a direct DELETE of yourself: 403, a confirmation is needed', async () => {
      expect((await member.delete(`/users/${id}`, { headers })).status()).toBe(403);
    });

    const started = await test.step('start: 202, no email or secret in the answer', async () => {
      const res = await member.post(`/users/${id}/deletion-challenge`);
      expect(res.status()).toBe(202);
      const body = (await res.json()) as { challengeId: string; method: 'otp' | 'magic_link' };
      expect(JSON.stringify(body)).not.toContain('@');
      return body;
    });

    const letter = await waitForLetterText(user.email);
    const secret =
      started.method === 'otp'
        ? { challengeId: started.challengeId, code: extractOtp(letter) }
        : { token: extractIdToken(letter) };

    await test.step('a wrong secret: 400, the account is still there', async () => {
      const data =
        'code' in secret
          ? { ...secret, code: secret.code === '000000' ? '111111' : '000000' }
          : { token: `${started.challengeId}.${'A'.repeat(43)}` };
      const res = await member.post(`/users/${id}/deletion-confirm`, { data, headers });
      expect(res.status()).toBe(400);
      expect((await member.get(`/users/${id}`)).status()).toBe(200);
    });

    await test.step('the secret from the letter: 202, the session is over', async () => {
      const res = await member.post(`/users/${id}/deletion-confirm`, { data: secret, headers });
      expect(res.status()).toBe(202);
      expect(await res.json()).toEqual({ jobId: key, status: 'queued', statusUrl });
      expect((await member.storageState()).cookies).toEqual([]);
      expect((await member.get(`/users/${id}`)).status()).toBe(401);
    });

    await test.step('the answer was lost: the same request without a session gives the same job', async () => {
      const repeat = await anonymous.post(`/users/${id}/deletion-confirm`, {
        data: secret,
        headers,
      });
      expect(repeat.status()).toBe(202);
      expect(await repeat.json()).toMatchObject({ jobId: key });
    });

    await test.step('the worker finishes the job', async () => {
      await expect
        .poll(
          async () => {
            const res = await anonymous.get(statusUrl, { headers: { 'Deletion-Receipt': key } });
            return ((await res.json()) as { status: string }).status;
          },
          { timeout: 60_000, intervals: [2_000] },
        )
        .toBe('succeeded');
    });
  } finally {
    await member.dispose();
    await anonymous.dispose();
  }
});
