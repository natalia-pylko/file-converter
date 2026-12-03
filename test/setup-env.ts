import { initializeTransactionalContext, StorageDriver } from 'typeorm-transactional';

import { TEST_DB } from './test-db';

/**
 * Runs before each e2e test file (Jest `setupFiles`).
 * Real env vars win over `.env` in @nestjs/config, so the app connects to the test database.
 * Migrations are already applied by global-setup.ts.
 */
process.env.POSTGRES_DB = TEST_DB;
process.env.POSTGRES_MIGRATIONS_RUN = 'false';
// /health runs the real checks (database ping) in e2e, whatever the local .env says.
process.env.HEALTH_CHECK_ENABLED = 'true';
// Feature 01 e2e expect instant activation, whatever the local .env says. Feature 02 e2e override
// RegistrationSettings and MailService instead of env (env is frozen when ConfigModule is imported).
process.env.REGISTRATION_CONFIRMATION_ENABLED = 'false';
process.env.CONFIRMATION_HMAC_SECRET = 'test-hmac-secret-of-at-least-32-characters';
process.env.REGISTRATION_CONFIRM_URL = 'http://localhost:5174/confirm-email';
process.env.SMTP_HOST = 'localhost';
process.env.SMTP_PORT = '1025';
process.env.SMTP_FROM = 'no-reply@file-converter.local';
// No proxy, whatever the local .env says; trust-proxy.e2e-spec passes its own value.
process.env.TRUST_PROXY = '';
// 10 parallel confirms + their registers must not hit the global limit (default 10).
process.env.THROTTLE_GLOBAL_LIMIT = '30';

// Same as main.ts: must run before any DataSource is created.
initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });
