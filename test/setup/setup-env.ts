import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
process.env.JWT_ACCESS_SECRET = 'test-jwt-access-secret-of-at-least-32-bytes';
process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-of-at-least-32-bytes';
process.env.AUDIT_HMAC_KEY = 'test-audit-hmac-key-of-at-least-32-bytes';
process.env.JWT_ISSUER = 'file-converter-api';
process.env.JWT_AUDIENCE = 'file-converter-web';
process.env.REGISTRATION_CONFIRM_URL = 'http://localhost:5174/confirm-email';
// Direct login; confirmation e2e override LoginConfirmationSettings.
process.env.LOGIN_EMAIL_CONFIRMATION_ENABLED = 'false';
process.env.LOGIN_CHALLENGE_HMAC_KEY = 'test-login-challenge-hmac-key-of-32-bytes';
process.env.LOGIN_CONFIRM_URL = 'http://localhost:5174/confirm-login';
process.env.EMAIL_CHANGE_HMAC_KEY = 'test-email-change-hmac-key-of-32-bytes';
process.env.EMAIL_CHANGE_CONFIRM_URL = 'http://localhost:5174/confirm-email-change';
process.env.DELETION_CHALLENGE_HMAC_KEY = 'test-deletion-challenge-hmac-key-32-bytes';
process.env.DELETION_CONFIRM_URL = 'http://localhost:5174/confirm-deletion';
// Two keys: e2e check that a cursor signed before a rotation still works.
process.env.USER_LIST_CURSOR_ACTIVE_KEY_ID = 'current';
process.env.USER_LIST_CURSOR_HMAC_KEYS =
  'old:test-old-user-list-cursor-key-of-32-bytes,current:test-current-user-list-cursor-key-32-bytes';
process.env.SMTP_HOST = 'localhost';
process.env.SMTP_PORT = '1025';
process.env.SMTP_FROM = 'no-reply@file-converter.local';
process.env.TRUST_PROXY = '';
// DB 1 of the docker-compose Redis: flushed before every test (flush-redis.ts), dev data in DB 0 stays.
process.env.REDIS_URL = 'redis://localhost:6380/1';
// Above every named limit (user list: 120/min per IP), so e2e can reach each of them; default is 10.
process.env.THROTTLE_GLOBAL_LIMIT = '150';
// No timers in e2e: cleanup tests call the worker by hand with their own clock.
process.env.STORAGE_CLEANUP_ENABLED = 'false';
process.env.TRANSFORM_RETENTION_ENABLED = 'false';
process.env.DELETION_WORKER_ENABLED = 'false';
process.env.TRANSFORM_STORAGE_WORKER_ENABLED = 'false';
process.env.CHALLENGE_RETENTION_ENABLED = 'false';
process.env.DELETION_WORKER_INTERVAL_MS = '10000';
process.env.DELETION_WORKER_LEASE_SECONDS = '300';
// Outside the project: a dev server cleans and uses ./storage/tmp.
process.env.TRANSFORM_TEMP_DIR = join(tmpdir(), 'file-converter-e2e');
process.env.TRANSFORM_STORAGE_DIR = join(tmpdir(), 'file-converter-e2e-storage');

// Same as main.ts: must run before any DataSource is created.
initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });
