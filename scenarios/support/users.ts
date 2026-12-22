import { randomBytes } from 'node:crypto';

import { APIRequestContext, expect } from '@playwright/test';

import { extractMagicToken, extractOtp, waitForLetterText } from './mailpit';

/** The `scn-` prefix marks scenario users in the dev DB, so they are easy to find and clean up. */
export const SCENARIO_EMAIL_PREFIX = 'scn-';

export interface ScenarioUser {
  email: string;
  password: string;
}

/** A new address and a random password for each run: nothing is shared or stored. */
export function newScenarioUser(): ScenarioUser {
  return {
    email: `${SCENARIO_EMAIL_PREFIX}${randomBytes(6).toString('hex')}@example.com`,
    password: `Aa1-${randomBytes(9).toString('hex')}`,
  };
}

/** Registers the user; if the app asks for confirmation, confirms from the real letter. Returns the new user id and whether a letter was used. */
export async function registerAndActivate(
  request: APIRequestContext,
  user: ScenarioUser,
): Promise<{ id: string; usedLetter: boolean }> {
  const registered = await request.post('/auth/register', { data: user });
  if (registered.status() === 201) {
    // confirmation is off: the user is active at once
    return { id: ((await registered.json()) as { id: string }).id, usedLetter: false };
  }
  expect(
    registered.status(),
    'register (429: the per-IP register limit, THROTTLE_REGISTER_LIMIT, is 5 a minute: wait a minute or raise it in .env)',
  ).toBe(202);
  const { method, attemptId } = (await registered.json()) as { method: string; attemptId: string };

  const letter = await waitForLetterText(user.email);
  const data =
    method === 'otp'
      ? { attemptId, code: extractOtp(letter) }
      : { token: extractMagicToken(letter) };
  const confirmed = await request.post('/auth/register/confirm', { data });
  expect(confirmed.status(), 'confirm').toBe(200);
  return { id: ((await confirmed.json()) as { id: string }).id, usedLetter: true };
}
