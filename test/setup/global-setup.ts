import 'dotenv/config';

import type { Config } from '@jest/types';
import { DataSource } from 'typeorm';

import { createDataSource } from '../../src/database/data-source';

import { TEST_DB_TEMPLATE } from './test-db';
import { workerResources } from './worker-resources';

/** Once before all e2e: a freshly migrated template, then one copy of it per Jest worker. */
export default async function globalSetup(globalConfig: Config.GlobalConfig): Promise<void> {
  // Connect to the dev database only to create the test ones.
  const admin = await createDataSource().initialize();
  try {
    await recreate(admin, TEST_DB_TEMPLATE);
    const template = await createDataSource(TEST_DB_TEMPLATE).initialize();
    try {
      await template.runMigrations();
    } finally {
      await template.destroy();
    }

    // One by one: CREATE ... TEMPLATE fails while another session uses the template.
    for (let id = 1; id <= globalConfig.maxWorkers; id++) {
      await recreate(admin, workerResources(id).database, TEST_DB_TEMPLATE);
    }
  } finally {
    await admin.destroy();
  }
}

// Names are our constants: CREATE/DROP DATABASE do not accept bind parameters.
async function recreate(admin: DataSource, name: string, template?: string): Promise<void> {
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${name}"${template ? ` TEMPLATE "${template}"` : ''}`);
}
