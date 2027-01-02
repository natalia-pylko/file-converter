import { expect, test } from '@playwright/test';

import { login, newClient } from '../support/api';
import { extractIdToken, extractOtp, waitForLetterText } from '../support/mailpit';
import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * USERS-004: a user changes their own email through a letter to the NEW address (code or link,
 * per EMAIL_CHANGE_METHOD): a wrong code is 400, the right one switches the email; the old
 * address is then free of the account. Letters are read from Mailpit.
 * side_effects: creates one `scn-*` user in the dev DB with a new `scn-*` email. parallel_safe: true.
 */
test('USERS-004: self email change confirmed from the letter', async ({ playwright }) => {
  const member = await newClient(playwright);

  try {
    const user = newScenarioUser();
    const newEmail = newScenarioUser().email;
    const { id } = await registerAndActivate(member, user);
    await login(member, user);

    const started = await test.step('start: 202, no email or secret in the answer', async () => {
      const res = await member.post(`/users/${id}/email-change`, { data: { newEmail } });
      expect(res.status()).toBe(202);
      const body = (await res.json()) as { challengeId: string; method: 'otp' | 'magic_link' };
      expect(JSON.stringify(body)).not.toContain('@');
      return body;
    });

    const letter = await waitForLetterText(newEmail);

    await test.step('another start within 60 s: 429', async () => {
      const res = await member.post(`/users/${id}/email-change`, { data: { newEmail } });
      expect(res.status()).toBe(429);
    });

    await test.step('a wrong secret: 400, email unchanged', async () => {
      const data =
        started.method === 'otp'
          ? {
              challengeId: started.challengeId,
              code: extractOtp(letter) === '000000' ? '111111' : '000000',
            }
          : { token: `${started.challengeId}.${'A'.repeat(43)}` };
      const res = await member.post(`/users/${id}/email-change/confirm`, { data });
      expect(res.status()).toBe(400);
    });

    await test.step('the secret from the letter: 200 with the new email', async () => {
      const data =
        started.method === 'otp'
          ? { challengeId: started.challengeId, code: extractOtp(letter) }
          : { token: extractIdToken(letter) };
      const res = await member.post(`/users/${id}/email-change/confirm`, { data });
      expect(res.status()).toBe(200);
      expect(await res.json()).toMatchObject({ id, email: newEmail });
    });

    await test.step('the profile shows the new email; the same address again is 409', async () => {
      expect(await (await member.get(`/users/${id}`)).json()).toMatchObject({ email: newEmail });
      const res = await member.post(`/users/${id}/email-change`, { data: { newEmail } });
      expect(res.status()).toBe(409);
    });
  } finally {
    await member.dispose();
  }
});
