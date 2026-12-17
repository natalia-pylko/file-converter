/** Scenarios read the project `.env` (cwd is the repo root); real environment variables win. */
try {
  process.loadEnvFile('.env');
} catch {
  // no .env file: rely on the real environment
}

/** Where the app and Mailpit listen; override with env vars if your ports differ. */
export const BASE_URL = process.env.SCENARIO_BASE_URL ?? 'http://localhost:3007';
export const MAILPIT_URL = process.env.SCENARIO_MAILPIT_URL ?? 'http://localhost:8025';

/** The existing admin (the RBAC bootstrap user): the scenarios never create admins themselves. */
export function adminCredentials(): { email: string; password: string } {
  const email = process.env.SCENARIO_ADMIN_EMAIL;
  const password = process.env.SCENARIO_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('Set SCENARIO_ADMIN_EMAIL and SCENARIO_ADMIN_PASSWORD in .env');
  }
  return { email, password };
}
