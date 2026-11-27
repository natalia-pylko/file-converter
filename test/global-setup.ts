import 'dotenv/config';

import { createDataSource } from '../src/database/data-source';

import { TEST_DB } from './test-db';

/**
 * Runs once before all e2e tests (Jest `globalSetup`):
 * creates the test database if needed and applies all migrations to it.
 */
export default async function globalSetup(): Promise<void> {
  // Connect to the dev database only to create the test one.
  const admin = await createDataSource().initialize();
  try {
    const rows: unknown[] = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      TEST_DB,
    ]);
    if (rows.length === 0) {
      // CREATE DATABASE does not accept bind parameters; TEST_DB is a constant.
      await admin.query(`CREATE DATABASE "${TEST_DB}"`);
    }
  } finally {
    await admin.destroy();
  }

  const testDb = await createDataSource(TEST_DB).initialize();
  try {
    await testDb.runMigrations();
  } finally {
    await testDb.destroy();
  }
}
