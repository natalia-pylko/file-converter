import { initializeTransactionalContext, StorageDriver } from 'typeorm-transactional';

import { TEST_DB } from './test-db';

/**
 * Runs before each e2e test file (Jest `setupFiles`).
 * Real env vars win over `.env` in @nestjs/config, so the app connects to the test database.
 * Migrations are already applied by global-setup.ts.
 */
process.env.POSTGRES_DB = TEST_DB;
process.env.POSTGRES_MIGRATIONS_RUN = 'false';

// Same as main.ts: must run before any DataSource is created.
initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });
