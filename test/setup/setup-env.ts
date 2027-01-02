import { initializeTransactionalContext, StorageDriver } from 'typeorm-transactional';

import { workerResources } from './worker-resources';

const worker = workerResources(process.env.JEST_WORKER_ID);

// Real env vars win over .env in @nestjs/config, so these override the local .env.
process.env.POSTGRES_DB = worker.database;
process.env.POSTGRES_MIGRATIONS_RUN = 'false';
process.env.HEALTH_CHECK_ENABLED = 'true';
process.env.COOKIE_SECRET = 'test-cookie-secret-of-at-least-32-characters';
// Instant activation; confirmation e2e override RegistrationSettings instead (env is frozen on import).
process.env.REGISTRATION_CONFIRMATION_ENABLED = 'false';
process.env.CONFIRMATION_HMAC_SECRET = 'test-hmac-secret-of-at-least-32-characters';
// The lowest argon2 cost (allowed only under NODE_ENV=test): ~2 ms per hash instead of ~85 ms.
process.env.PASSWORD_HASH_MEMORY_KIB = '1024';
process.env.PASSWORD_HASH_TIME_COST = '1';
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
// Own DB of the docker-compose Redis per worker: flushed before every test (flush-redis.ts), dev data in DB 0 stays.
process.env.REDIS_URL = `redis://localhost:6380/${worker.redisDb}`;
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
process.env.TRANSFORM_TEMP_DIR = worker.tempDir;
process.env.TRANSFORM_STORAGE_DIR = worker.storageDir;
// Local MinIO of docker-compose; drivers stay local, S3 tests build the adapters themselves.
process.env.S3_ENDPOINT = 'http://localhost:9100';
process.env.S3_REGION = 'us-east-1';
process.env.S3_ACCESS_KEY_ID = 'file-converter';
process.env.S3_SECRET_ACCESS_KEY = 'file-converter-dev-secret';
process.env.S3_FORCE_PATH_STYLE = 'true';

// Same as main.ts: must run before any DataSource is created.
initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });
