import { APIRequestContext, expect, PlaywrightWorkerArgs } from '@playwright/test';

import { adminCredentials, BASE_URL } from './env';
import { ScenarioUser } from './users';

/** A client with its own cookie jar: two of them are two browsers (admin and user). */
export const newClient = (
  playwright: PlaywrightWorkerArgs['playwright'],
): Promise<APIRequestContext> => playwright.request.newContext({ baseURL: BASE_URL });

export async function login(client: APIRequestContext, credentials: ScenarioUser): Promise<void> {
  const res = await client.post('/auth/login', { data: credentials });
  expect(res.status(), 'login (is login email confirmation off?)').toBe(204);
}

export const loginAsAdmin = (client: APIRequestContext): Promise<void> =>
  login(client, adminCredentials());
