import { defineConfig } from '@playwright/test';

import { BASE_URL } from './support/env';

/** API scenarios against a running `npm run start:dev` (real HTTP, dev DB, Mailpit). */
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  // Scenarios write to one shared dev database: run them one at a time.
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  reporter: [['list']],
  outputDir: 'output/artifacts',
  use: { baseURL: BASE_URL },
});
