import Joi from 'joi';

import { Config } from './config.types';
import { isValidCorsOrigins } from './cors-origins';
import { hmacKeyRingProblem, parseHmacKeyRing } from './hmac-key-ring';
import { isValidTrustProxy } from './trust-proxy';

/**
 * HMAC key: at least 32 bytes (not chars), no default — a missing key stops the app at startup.
 * Differs from the listed keys: one leaked key must not open the others.
 */
const secretKey = (...differentFrom: (keyof Config)[]) =>
  Joi.string()
    .required()
    .invalid(...differentFrom.map((key) => Joi.ref(key)))
    .custom((value: string, helpers) =>
      Buffer.byteLength(value, 'utf8') >= 32 ? value : helpers.error('secret.short'),
    )
    .messages({
      'secret.short': '{{#label}} must be at least 32 bytes',
      'any.invalid': `{{#label}} must differ from ${differentFrom.join(', ')}`,
    });

/** Several keys `kid:secret,…` for rotation; every one is checked, not only the active. */
const secretKeyRing = (activeKidKey: keyof Config, ...differentFrom: (keyof Config)[]) =>
  Joi.string()
    .required()
    .custom((value: string, helpers) => {
      const env = (helpers.state.ancestors as Record<string, unknown>[])[0];
      const ring = parseHmacKeyRing(value);
      const problem = hmacKeyRingProblem(ring, String(env[activeKidKey]));
      if (problem) return helpers.error('keyRing.invalid', { problem });
      const others = differentFrom.map((key) => env[key]);
      return ring.some(({ secret }) => others.includes(secret))
        ? helpers.error('keyRing.shared')
        : value;
    })
    .messages({
      'keyRing.invalid': '{{#label}} {{#problem}}',
      'keyRing.shared': `{{#label}} must differ from ${differentFrom.join(', ')}`,
    });

/**
 * Goes into a letter as a link: only web schemes, never javascript: or data:.
 * No '#': the token is appended as #token=…, a second fragment would break it (hash-routed SPA).
 */
const confirmUrl = () =>
  Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .pattern(/^[^#]*$/, 'no fragment')
    .required();

const MIB = 1024 * 1024;
/** Above 50 MiB even an unchanged document would not fit the course's limit of the result. */
const maxInputBytes = () =>
  Joi.number()
    .integer()
    .min(1)
    .max(50 * MIB)
    .optional()
    .default(10 * MIB);

/** Argon2id cost: below OWASP's minimum only under NODE_ENV=test, where hashing speed is all that matters. */
const passwordHashCost = (fallback: number, minimum: number, testMinimum: number) =>
  Joi.number()
    .integer()
    .optional()
    .default(fallback)
    .when('NODE_ENV', {
      is: 'test',
      then: Joi.number().min(testMinimum),
      otherwise: Joi.number().min(minimum),
    });

const storageDriver = () => Joi.string().valid('local', 's3').optional().default('local');

/** Required as soon as either storage driver is s3. */
const requiredForS3 = () =>
  Joi.string()
    .optional()
    .empty('')
    .when('TRANSFORM_STORAGE_DRIVER', { is: 's3', then: Joi.required() })
    .when('USERS_PHOTO_STORAGE_DRIVER', { is: 's3', then: Joi.required() });

const offInProduction = () =>
  Joi.boolean()
    .optional()
    .default(false)
    .when('NODE_ENV', { is: 'production', then: Joi.valid(false) });

export const configValidationSchema = Joi.object<Config>({
  PORT: Joi.number().port().required(),
  NODE_ENV: Joi.string().valid('development', 'production', 'test').required(),

  // Cookie secret: no default and at least 32 chars, so a public placeholder cannot reach production.
  COOKIE_SECRET: Joi.string().min(32).required(),

  // CORS + CSRF: comma-separated trusted browser origins. Required in production: localhost defaults would 403 the real frontend.
  CORS_ORIGINS: Joi.string()
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.required(),
      otherwise: Joi.optional().default(
        'http://localhost:5174,http://localhost:4200,http://localhost:8080',
      ),
    })
    .custom((value: string, helpers) =>
      isValidCorsOrigins(value) ? value : helpers.error('any.invalid'),
    ),

  // Health check options
  HEALTH_CHECK_ENABLED: Joi.boolean().optional().default(false),

  // Throttler options
  THROTTLE_GLOBAL_TTL: Joi.number().integer().positive().optional().default(10000),
  THROTTLE_GLOBAL_LIMIT: Joi.number().integer().positive().optional().default(10),
  THROTTLE_REGISTER_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_REGISTER_LIMIT: Joi.number().integer().positive().optional().default(5),
  THROTTLE_RESEND_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_RESEND_LIMIT: Joi.number().integer().positive().optional().default(5),
  THROTTLE_CONFIRM_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_CONFIRM_LIMIT: Joi.number().integer().positive().optional().default(20),
  THROTTLE_LOGIN_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_LOGIN_LIMIT: Joi.number().integer().positive().optional().default(30),
  THROTTLE_REFRESH_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_REFRESH_LIMIT: Joi.number().integer().positive().optional().default(30),
  THROTTLE_DELETION_STATUS_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_DELETION_STATUS_LIMIT: Joi.number().integer().positive().optional().default(60),

  // Receiving one request. Not below the 60 s Node gives the headers: a smaller value has no effect.
  HTTP_REQUEST_TIMEOUT_MS: Joi.number().integer().min(60000).optional().default(120000),

  // Proxies trusted to set X-Forwarded-For (see trust-proxy.ts)
  TRUST_PROXY: Joi.string()
    .allow('')
    .optional()
    .default('')
    .custom((value: string, helpers) =>
      isValidTrustProxy(value) ? value : helpers.error('any.invalid'),
    ),

  // Registration confirmation. Secret and URL are required even when off, so turning it on cannot fail later.
  REGISTRATION_CONFIRMATION_ENABLED: Joi.boolean().optional().default(false),
  REGISTRATION_CONFIRMATION_METHOD: Joi.string()
    .valid('otp', 'magic_link')
    .optional()
    .default('otp'),
  CONFIRMATION_HMAC_SECRET: Joi.string().min(32).required(),
  REGISTRATION_CONFIRM_URL: confirmUrl(),

  // Authentication: password hash cost, JWT keys, audit key for log ids of unknown emails, auth cookies.
  // Defaults are argon2's own (64 MiB, 3 passes); OWASP minimum is 19 MiB with 2 passes; argon2 needs 1 MiB.
  PASSWORD_HASH_MEMORY_KIB: passwordHashCost(65536, 19456, 1024),
  PASSWORD_HASH_TIME_COST: passwordHashCost(3, 2, 1),
  JWT_ACCESS_SECRET: secretKey('CONFIRMATION_HMAC_SECRET', 'COOKIE_SECRET'),
  JWT_REFRESH_SECRET: secretKey('JWT_ACCESS_SECRET', 'CONFIRMATION_HMAC_SECRET', 'COOKIE_SECRET'),
  AUDIT_HMAC_KEY: secretKey(
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'CONFIRMATION_HMAC_SECRET',
    'COOKIE_SECRET',
  ),
  // Same values on sign and verify: a token for another app or service is rejected.
  JWT_ISSUER: Joi.string().required(),
  JWT_AUDIENCE: Joi.string().required(),
  // strict: frontend and API share one site; none: a trusted frontend on another site (needs HTTPS).
  AUTH_COOKIE_SAME_SITE: Joi.string().valid('strict', 'none').optional().default('strict'),

  // Login email confirmation. Key and URL are required even when off, so turning it on cannot fail later.
  LOGIN_EMAIL_CONFIRMATION_ENABLED: Joi.boolean().optional().default(false),
  LOGIN_EMAIL_CONFIRMATION_METHOD: Joi.string()
    .valid('otp', 'magic_link')
    .optional()
    .default('otp'),
  LOGIN_CHALLENGE_HMAC_KEY: secretKey(
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'AUDIT_HMAC_KEY',
    'CONFIRMATION_HMAC_SECRET',
    'COOKIE_SECRET',
  ),
  LOGIN_CONFIRM_URL: confirmUrl(),

  // Email change (3.1.5): always confirmed by a letter to the new address; own key, never shared.
  EMAIL_CHANGE_METHOD: Joi.string().valid('otp', 'magic_link').optional().default('otp'),
  EMAIL_CHANGE_HMAC_KEY: secretKey(
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'AUDIT_HMAC_KEY',
    'CONFIRMATION_HMAC_SECRET',
    'LOGIN_CHALLENGE_HMAC_KEY',
    'COOKIE_SECRET',
  ),
  EMAIL_CHANGE_CONFIRM_URL: confirmUrl(),

  // Self deletion (3.1.6): always confirmed by a letter to the current address; own key, never shared.
  DELETION_CONFIRMATION_METHOD: Joi.string().valid('otp', 'magic_link').optional().default('otp'),
  DELETION_CHALLENGE_HMAC_KEY: secretKey(
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'AUDIT_HMAC_KEY',
    'CONFIRMATION_HMAC_SECRET',
    'LOGIN_CHALLENGE_HMAC_KEY',
    'EMAIL_CHANGE_HMAC_KEY',
    'COOKIE_SECRET',
  ),
  DELETION_CONFIRM_URL: confirmUrl(),

  // User list (3.1.7): keys that sign the page cursor; new cursors use the active one, the rest still verify.
  USER_LIST_CURSOR_ACTIVE_KEY_ID: Joi.string().required(),
  USER_LIST_CURSOR_HMAC_KEYS: secretKeyRing(
    'USER_LIST_CURSOR_ACTIVE_KEY_ID',
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'AUDIT_HMAC_KEY',
    'CONFIRMATION_HMAC_SECRET',
    'LOGIN_CHALLENGE_HMAC_KEY',
    'EMAIL_CHANGE_HMAC_KEY',
    'DELETION_CHALLENGE_HMAC_KEY',
    'COOKIE_SECRET',
  ),

  // SMTP (Mailpit locally)
  SMTP_HOST: Joi.string().hostname().required(),
  SMTP_PORT: Joi.number().port().required(),
  SMTP_SECURE: Joi.boolean().optional().default(false),
  // Empty = no auth (Mailpit). `SMTP_USER=` in .env is an empty string, not a missing key.
  SMTP_USER: Joi.string().allow('').optional(),
  SMTP_PASSWORD: Joi.string().allow('').optional(),
  // tlds off: local sender domains like file-converter.local are fine.
  SMTP_FROM: Joi.string()
    .email({ tlds: { allow: false } })
    .required(),

  // PostgreSQL database options
  POSTGRES_HOST: Joi.string().hostname().required(),
  POSTGRES_PORT: Joi.number().port().required(),
  POSTGRES_USER: Joi.string().required(),
  POSTGRES_PASSWORD: Joi.string().required(),
  POSTGRES_DB: Joi.string().required(),
  // Synchronize may drop columns; the SQL log carries personal data.
  POSTGRES_SYNCHRONIZE: offInProduction(),
  POSTGRES_LOGGING: offInProduction(),
  POSTGRES_MIGRATIONS_RUN: Joi.boolean().optional().default(false),
  // How long a request waits for the database before 503. Idle: no query inside an open transaction
  // (files are written and deleted there).
  POSTGRES_CONNECT_TIMEOUT_MS: Joi.number().integer().min(100).optional().default(5000),
  POSTGRES_STATEMENT_TIMEOUT_MS: Joi.number().integer().min(100).optional().default(15000),
  POSTGRES_LOCK_TIMEOUT_MS: Joi.number().integer().min(100).optional().default(5000),
  POSTGRES_IDLE_TX_TIMEOUT_MS: Joi.number().integer().min(1000).optional().default(60000),

  // Redis
  REDIS_URL: Joi.string()
    .uri({ scheme: ['redis', 'rediss'] })
    .required(),

  // Users. Public address of this API: the origin of photoUrl; production must be https.
  PUBLIC_API_BASE_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .pattern(/^[^?#]*[^/?#]$/, 'no trailing slash, query or fragment')
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.string()
        .pattern(/^https:\/\//, 'https')
        .required(),
      otherwise: Joi.optional().default(
        (parent: { PORT: number }) => `http://localhost:${parent.PORT}`,
      ),
    }),
  USERS_PHOTO_DIR: Joi.string().optional().default('./storage/photos'),
  // Per-user read limits (own profile and photo / someone else's) in one TTL window.
  THROTTLE_USER_READ_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_USER_READ_OWN_LIMIT: Joi.number().integer().positive().optional().default(120),
  THROTTLE_USER_READ_FOREIGN_LIMIT: Joi.number().integer().positive().optional().default(60),
  // Course 3.1.5: at most 30 profile changes (PATCH and photo) per user an hour.
  THROTTLE_USER_UPDATE_TTL: Joi.number().integer().positive().optional().default(3600000),
  THROTTLE_USER_UPDATE_LIMIT: Joi.number().integer().positive().optional().default(30),
  // Course 3.1.7: pages of the user list, per administrator and per IP in one TTL window.
  THROTTLE_USER_LIST_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_USER_LIST_LIMIT: Joi.number().integer().positive().optional().default(60),
  THROTTLE_USER_LIST_IP_LIMIT: Joi.number().integer().positive().optional().default(120),
  // Course 5.2.3: pages of the conversion history per user; rows older than the retention are removed.
  THROTTLE_HISTORY_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_HISTORY_LIMIT: Joi.number().integer().positive().optional().default(60),
  TRANSFORM_HISTORY_RETENTION_DAYS: Joi.number().integer().min(1).max(3650).optional().default(90),
  TRANSFORM_RETENTION_ENABLED: Joi.boolean().optional().default(true),
  TRANSFORM_RETENTION_INTERVAL_MS: Joi.number().integer().min(1000).optional().default(3600000),
  // Saved conversion results: storage, lifetime of a file, background writer, download limit.
  TRANSFORM_STORAGE_DRIVER: storageDriver(),
  TRANSFORM_STORAGE_DIR: Joi.string().optional().default('./storage/results'),
  TRANSFORM_FILE_RETENTION_DAYS: Joi.number().integer().min(1).max(3650).optional().default(90),
  TRANSFORM_STORAGE_WORKER_ENABLED: Joi.boolean().optional().default(true),
  TRANSFORM_STORAGE_WORKER_INTERVAL_MS: Joi.number().integer().min(1000).optional().default(5000),
  THROTTLE_DOWNLOAD_TTL: Joi.number().integer().positive().optional().default(60000),
  THROTTLE_DOWNLOAD_LIMIT: Joi.number().integer().positive().optional().default(60),
  // Profile photos storage and the S3 backend shared with saved results. No endpoint means AWS.
  USERS_PHOTO_STORAGE_DRIVER: storageDriver(),
  S3_ENDPOINT: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .optional()
    .empty(''),
  S3_REGION: Joi.string().optional().default('us-east-1'),
  S3_BUCKET: requiredForS3(),
  // Without keys the SDK uses the server role (EC2).
  S3_ACCESS_KEY_ID: Joi.string().optional().empty(''),
  S3_SECRET_ACCESS_KEY: Joi.string().optional().empty(''),
  S3_FORCE_PATH_STYLE: Joi.boolean().optional().default(false),
  S3_REQUEST_TIMEOUT_MS: Joi.number().integer().min(1000).max(60000).optional().default(10000),
  // Background removal of replaced, cleared and orphan photo objects (e2e switch the timers off).
  STORAGE_CLEANUP_ENABLED: Joi.boolean().optional().default(true),
  STORAGE_CLEANUP_INTERVAL_MS: Joi.number().integer().min(1000).optional().default(30000),
  STORAGE_ORPHAN_SCAN_INTERVAL_MS: Joi.number().integer().min(60000).optional().default(900000),

  // Background deletion of users accepted by DELETE (e2e switch the timer off).
  DELETION_WORKER_ENABLED: Joi.boolean().optional().default(true),
  DELETION_WORKER_INTERVAL_MS: Joi.number().integer().min(1000).optional().default(10000),
  DELETION_WORKER_LEASE_SECONDS: Joi.number().integer().min(60).optional().default(300),

  // Login, email change and deletion attempts last sent more than N days ago are removed.
  CHALLENGE_RETENTION_DAYS: Joi.number().integer().min(1).max(3650).optional().default(30),
  CHALLENGE_RETENTION_ENABLED: Joi.boolean().optional().default(true),
  // Upper bound: setInterval takes at most a signed 32-bit delay.
  CHALLENGE_RETENTION_INTERVAL_MS: Joi.number()
    .integer()
    .min(1000)
    .max(2147483647)
    .optional()
    .default(86400000),

  // File conversion (4.2.1): input limit of each format is 10 MiB by default.
  TRANSFORM_TEMP_DIR: Joi.string().optional().default('./storage/tmp'),
  TRANSFORM_CSV_MAX_BYTES: maxInputBytes(),
  TRANSFORM_JSON_MAX_BYTES: maxInputBytes(),
  TRANSFORM_XML_MAX_BYTES: maxInputBytes(),
  TRANSFORM_YAML_MAX_BYTES: maxInputBytes(),
  // Threads × memory is the most the conversions take on top of the API process.
  TRANSFORM_POOL_THREADS: Joi.number().integer().min(1).max(32).optional().default(2),
  TRANSFORM_POOL_QUEUE: Joi.number().integer().min(0).optional().default(8),
  // Below 256 MB V8 may abort the whole process instead of the one thread.
  TRANSFORM_WORKER_MEMORY_MB: Joi.number().integer().min(256).optional().default(1024),
  // Images (4.2.2): each conversion is a process of its own, on top of the text threads.
  TRANSFORM_PNG_MAX_BYTES: maxInputBytes(),
  TRANSFORM_JPEG_MAX_BYTES: maxInputBytes(),
  TRANSFORM_SVG_MAX_BYTES: maxInputBytes(),
  TRANSFORM_IMAGE_PROCESSES: Joi.number().integer().min(1).max(32).optional().default(2),
  TRANSFORM_IMAGE_QUEUE: Joi.number().integer().min(0).optional().default(8),
  // Conversions of one user at once, text and images together.
  TRANSFORM_USER_CONCURRENCY: Joi.number().integer().min(1).max(32).optional().default(2),

  // RBAC: user who gets the admin role at startup. Empty in .env = not set.
  RBAC_BOOTSTRAP_ADMIN_USER_ID: Joi.string().uuid().optional().empty(''),
})
  .and('S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY')
  .custom((config: Config, helpers) =>
    // Here and not in the key: Joi does not check a default value against another key.
    config.POSTGRES_LOCK_TIMEOUT_MS < config.POSTGRES_STATEMENT_TIMEOUT_MS
      ? config
      : helpers.message({
          custom: '"POSTGRES_LOCK_TIMEOUT_MS" must be less than "POSTGRES_STATEMENT_TIMEOUT_MS"',
        }),
  );
