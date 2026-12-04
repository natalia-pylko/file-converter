import { initializeTransactionalContext, StorageDriver } from 'typeorm-transactional';

import { TEST_DB } from './test-db';

// Real env vars win over .env in @nestjs/config, so these override the local .env.
process.env.POSTGRES_DB = TEST_DB;
process.env.POSTGRES_MIGRATIONS_RUN = 'false';
process.env.HEALTH_CHECK_ENABLED = 'true';
process.env.COOKIE_SECRET = 'test-cookie-secret-of-at-least-32-characters';
// Instant activation; confirmation e2e override RegistrationSettings instead (env is frozen on import).
process.env.REGISTRATION_CONFIRMATION_ENABLED = 'false';
process.env.CONFIRMATION_HMAC_SECRET = 'test-hmac-secret-of-at-least-32-characters';
process.env.REGISTRATION_CONFIRM_URL = 'http://localhost:5174/confirm-email';
process.env.SMTP_HOST = 'localhost';
process.env.SMTP_PORT = '1025';
process.env.SMTP_FROM = 'no-reply@file-converter.local';
process.env.TRUST_PROXY = '';
// 10 parallel confirms + their registers must not hit the global limit (default 10).
process.env.THROTTLE_GLOBAL_LIMIT = '30';

// Same as main.ts: must run before any DataSource is created.
initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });
