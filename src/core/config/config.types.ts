/** After Joi validation: a key with a default is always present, so only keys without one are optional. */
export interface Config {
  PORT: number;
  NODE_ENV: 'development' | 'production' | 'test';

  // Cookie secret
  COOKIE_SECRET: string;

  // CORS: comma-separated list of trusted browser origins
  CORS_ORIGINS: string;

  // Health check options
  HEALTH_CHECK_ENABLED: boolean;

  // Throttler options
  THROTTLE_GLOBAL_TTL: number;
  THROTTLE_GLOBAL_LIMIT: number;
  THROTTLE_REGISTER_TTL: number;
  THROTTLE_REGISTER_LIMIT: number;
  THROTTLE_RESEND_TTL: number;
  THROTTLE_RESEND_LIMIT: number;
  THROTTLE_CONFIRM_TTL: number;
  THROTTLE_CONFIRM_LIMIT: number;
  THROTTLE_LOGIN_TTL: number;
  THROTTLE_LOGIN_LIMIT: number;
  THROTTLE_REFRESH_TTL: number;
  THROTTLE_REFRESH_LIMIT: number;
  THROTTLE_DELETION_STATUS_TTL: number;
  THROTTLE_DELETION_STATUS_LIMIT: number;

  // Proxies trusted to set X-Forwarded-For
  TRUST_PROXY: string;
  HTTP_REQUEST_TIMEOUT_MS: number;

  // Registration confirmation
  REGISTRATION_CONFIRMATION_ENABLED: boolean;
  REGISTRATION_CONFIRMATION_METHOD: 'otp' | 'magic_link';
  CONFIRMATION_HMAC_SECRET: string;
  REGISTRATION_CONFIRM_URL: string;

  // Authentication
  PASSWORD_HASH_MEMORY_KIB: number;
  PASSWORD_HASH_TIME_COST: number;
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  AUDIT_HMAC_KEY: string;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  AUTH_COOKIE_SAME_SITE: 'strict' | 'none';

  // Login email confirmation (second step after the password)
  LOGIN_EMAIL_CONFIRMATION_ENABLED: boolean;
  LOGIN_EMAIL_CONFIRMATION_METHOD: 'otp' | 'magic_link';
  LOGIN_CHALLENGE_HMAC_KEY: string;
  LOGIN_CONFIRM_URL: string;

  // Email change confirmation (letter to the new address)
  EMAIL_CHANGE_METHOD: 'otp' | 'magic_link';
  EMAIL_CHANGE_HMAC_KEY: string;
  EMAIL_CHANGE_CONFIRM_URL: string;

  // Self deletion confirmation (letter to the current address)
  DELETION_CONFIRMATION_METHOD: 'otp' | 'magic_link';
  DELETION_CHALLENGE_HMAC_KEY: string;
  DELETION_CONFIRM_URL: string;

  // SMTP (Mailpit locally)
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_USER?: string;
  SMTP_PASSWORD?: string;
  SMTP_FROM: string;

  // PostgreSQL database options
  POSTGRES_HOST: string;
  POSTGRES_PORT: number;
  POSTGRES_USER: string;
  POSTGRES_PASSWORD: string;
  POSTGRES_DB: string;
  POSTGRES_SYNCHRONIZE: boolean;
  POSTGRES_LOGGING: boolean;
  POSTGRES_MIGRATIONS_RUN: boolean;
  POSTGRES_CONNECT_TIMEOUT_MS: number;
  POSTGRES_STATEMENT_TIMEOUT_MS: number;
  POSTGRES_LOCK_TIMEOUT_MS: number;
  POSTGRES_IDLE_TX_TIMEOUT_MS: number;

  // Redis: rate-limit counters
  REDIS_URL: string;

  // Users: public address of this API (photoUrl), photo folder, per-user read limits
  PUBLIC_API_BASE_URL: string;
  USERS_PHOTO_DIR: string;
  THROTTLE_USER_READ_TTL: number;
  THROTTLE_USER_READ_OWN_LIMIT: number;
  THROTTLE_USER_READ_FOREIGN_LIMIT: number;
  THROTTLE_USER_UPDATE_TTL: number;
  THROTTLE_USER_UPDATE_LIMIT: number;

  // User list for administrators: cursor signing keys, limits per user and per IP
  USER_LIST_CURSOR_ACTIVE_KEY_ID: string;
  USER_LIST_CURSOR_HMAC_KEYS: string;
  THROTTLE_USER_LIST_TTL: number;
  THROTTLE_USER_LIST_LIMIT: number;
  THROTTLE_USER_LIST_IP_LIMIT: number;

  // Conversion history (5.2.3): pages per user, how long rows are kept
  THROTTLE_HISTORY_TTL: number;
  THROTTLE_HISTORY_LIMIT: number;
  TRANSFORM_HISTORY_RETENTION_DAYS: number;
  TRANSFORM_RETENTION_ENABLED: boolean;
  TRANSFORM_RETENTION_INTERVAL_MS: number;

  // Saved results: storage, lifetime of a file, background writer, download limit
  TRANSFORM_STORAGE_DRIVER: 'local' | 's3';
  TRANSFORM_STORAGE_DIR: string;
  TRANSFORM_FILE_RETENTION_DAYS: number;
  TRANSFORM_STORAGE_WORKER_ENABLED: boolean;
  TRANSFORM_STORAGE_WORKER_INTERVAL_MS: number;
  THROTTLE_DOWNLOAD_TTL: number;
  THROTTLE_DOWNLOAD_LIMIT: number;

  // Photo storage and the S3 backend; bucket and keys are present when a driver is s3
  USERS_PHOTO_STORAGE_DRIVER: 'local' | 's3';
  S3_ENDPOINT?: string;
  S3_REGION: string;
  S3_BUCKET?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  S3_FORCE_PATH_STYLE: boolean;
  S3_REQUEST_TIMEOUT_MS: number;

  // Background workers
  STORAGE_CLEANUP_ENABLED: boolean;
  STORAGE_CLEANUP_INTERVAL_MS: number;
  STORAGE_ORPHAN_SCAN_INTERVAL_MS: number;
  DELETION_WORKER_ENABLED: boolean;
  DELETION_WORKER_INTERVAL_MS: number;
  DELETION_WORKER_LEASE_SECONDS: number;
  CHALLENGE_RETENTION_DAYS: number;
  CHALLENGE_RETENTION_ENABLED: boolean;
  CHALLENGE_RETENTION_INTERVAL_MS: number;

  // File conversion: temporary folder, input limit of each format, worker threads
  TRANSFORM_TEMP_DIR: string;
  TRANSFORM_CSV_MAX_BYTES: number;
  TRANSFORM_JSON_MAX_BYTES: number;
  TRANSFORM_XML_MAX_BYTES: number;
  TRANSFORM_YAML_MAX_BYTES: number;
  TRANSFORM_POOL_THREADS: number;
  TRANSFORM_POOL_QUEUE: number;
  TRANSFORM_WORKER_MEMORY_MB: number;
  TRANSFORM_PNG_MAX_BYTES: number;
  TRANSFORM_JPEG_MAX_BYTES: number;
  TRANSFORM_SVG_MAX_BYTES: number;
  TRANSFORM_IMAGE_PROCESSES: number;
  TRANSFORM_IMAGE_QUEUE: number;
  TRANSFORM_USER_CONCURRENCY: number;

  // RBAC: user who gets the admin role at startup
  RBAC_BOOTSTRAP_ADMIN_USER_ID?: string;
}
