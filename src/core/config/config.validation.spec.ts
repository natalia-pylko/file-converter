import type { Config } from './config.types';
import { configValidationSchema } from './config.validation';

/** Minimal valid environment; tests override one variable at a time. */
const baseEnv = {
  PORT: '3007',
  NODE_ENV: 'test',
  COOKIE_SECRET: 'c'.repeat(32),
  POSTGRES_HOST: 'localhost',
  POSTGRES_PORT: '5433',
  POSTGRES_USER: 'postgres',
  POSTGRES_PASSWORD: 'postgres',
  POSTGRES_DB: 'app',
  CONFIRMATION_HMAC_SECRET: 'a'.repeat(32),
  JWT_ACCESS_SECRET: 'j'.repeat(32),
  JWT_REFRESH_SECRET: 'r'.repeat(32),
  AUDIT_HMAC_KEY: 'h'.repeat(32),
  LOGIN_CHALLENGE_HMAC_KEY: 'l'.repeat(32),
  LOGIN_CONFIRM_URL: 'http://localhost:5174/confirm-login',
  EMAIL_CHANGE_HMAC_KEY: 'e'.repeat(32),
  DELETION_CHALLENGE_HMAC_KEY: 'd'.repeat(32),
  DELETION_CONFIRM_URL: 'http://localhost:5174/confirm-deletion',
  EMAIL_CHANGE_CONFIRM_URL: 'http://localhost:5174/confirm-email-change',
  USER_LIST_CURSOR_ACTIVE_KEY_ID: 'current',
  USER_LIST_CURSOR_HMAC_KEYS: `old:${'o'.repeat(32)},current:${'n'.repeat(32)}`,
  JWT_ISSUER: 'file-converter-api',
  JWT_AUDIENCE: 'file-converter-web',
  REGISTRATION_CONFIRM_URL: 'http://localhost:5174/confirm-email',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_FROM: 'no-reply@file-converter.local',
  REDIS_URL: 'redis://localhost:6380',
};

type Env = Partial<Record<string, string>>;

const errorFor = (env: Env): string | undefined =>
  configValidationSchema.validate(env).error?.message;

const without = (key: keyof typeof baseEnv): Env => {
  const env: Env = { ...baseEnv };
  delete env[key];
  return env;
};

describe('configValidationSchema', () => {
  it('fills defaults for optional settings', () => {
    const result = configValidationSchema.validate(baseEnv);

    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({
      HTTP_REQUEST_TIMEOUT_MS: 120000,
      POSTGRES_CONNECT_TIMEOUT_MS: 5000,
      POSTGRES_STATEMENT_TIMEOUT_MS: 15000,
      POSTGRES_LOCK_TIMEOUT_MS: 5000,
      POSTGRES_IDLE_TX_TIMEOUT_MS: 60000,
      THROTTLE_REGISTER_TTL: 60000,
      THROTTLE_REGISTER_LIMIT: 5,
      THROTTLE_RESEND_TTL: 60000,
      THROTTLE_RESEND_LIMIT: 5,
      THROTTLE_CONFIRM_TTL: 60000,
      THROTTLE_CONFIRM_LIMIT: 20,
      CORS_ORIGINS: 'http://localhost:5174,http://localhost:4200,http://localhost:8080',
      REGISTRATION_CONFIRMATION_ENABLED: false,
      REGISTRATION_CONFIRMATION_METHOD: 'otp',
      TRANSFORM_TEMP_DIR: './storage/tmp',
      TRANSFORM_CSV_MAX_BYTES: 10485760,
      TRANSFORM_JSON_MAX_BYTES: 10485760,
      TRANSFORM_XML_MAX_BYTES: 10485760,
      TRANSFORM_YAML_MAX_BYTES: 10485760,
      TRANSFORM_POOL_THREADS: 2,
      TRANSFORM_POOL_QUEUE: 8,
      TRANSFORM_WORKER_MEMORY_MB: 1024,
      TRANSFORM_PNG_MAX_BYTES: 10485760,
      TRANSFORM_JPEG_MAX_BYTES: 10485760,
      TRANSFORM_SVG_MAX_BYTES: 10485760,
      TRANSFORM_IMAGE_PROCESSES: 2,
      TRANSFORM_IMAGE_QUEUE: 8,
      TRANSFORM_USER_CONCURRENCY: 2,
      SMTP_SECURE: false,
      THROTTLE_LOGIN_TTL: 60000,
      THROTTLE_LOGIN_LIMIT: 30,
      THROTTLE_REFRESH_TTL: 60000,
      THROTTLE_REFRESH_LIMIT: 30,
      AUTH_COOKIE_SAME_SITE: 'strict',
      LOGIN_EMAIL_CONFIRMATION_ENABLED: false,
      LOGIN_EMAIL_CONFIRMATION_METHOD: 'otp',
      EMAIL_CHANGE_METHOD: 'otp',
      DELETION_CONFIRMATION_METHOD: 'otp',
      PUBLIC_API_BASE_URL: 'http://localhost:3007',
      USERS_PHOTO_DIR: './storage/photos',
      THROTTLE_USER_READ_TTL: 60000,
      THROTTLE_USER_READ_OWN_LIMIT: 120,
      THROTTLE_USER_READ_FOREIGN_LIMIT: 60,
      THROTTLE_USER_UPDATE_TTL: 3600000,
      THROTTLE_USER_UPDATE_LIMIT: 30,
      THROTTLE_USER_LIST_TTL: 60000,
      THROTTLE_USER_LIST_LIMIT: 60,
      THROTTLE_USER_LIST_IP_LIMIT: 120,
      THROTTLE_HISTORY_TTL: 60000,
      THROTTLE_HISTORY_LIMIT: 60,
      TRANSFORM_HISTORY_RETENTION_DAYS: 90,
      TRANSFORM_RETENTION_ENABLED: true,
      TRANSFORM_RETENTION_INTERVAL_MS: 3600000,
      TRANSFORM_STORAGE_DRIVER: 'local',
      TRANSFORM_STORAGE_DIR: './storage/results',
      TRANSFORM_FILE_RETENTION_DAYS: 90,
      TRANSFORM_STORAGE_WORKER_ENABLED: true,
      TRANSFORM_STORAGE_WORKER_INTERVAL_MS: 5000,
      THROTTLE_DOWNLOAD_TTL: 60000,
      THROTTLE_DOWNLOAD_LIMIT: 60,
    });
  });

  it('reads empty S3 lines of .env as not set', () => {
    const empty = {
      S3_ENDPOINT: '',
      S3_BUCKET: '',
      S3_ACCESS_KEY_ID: '',
      S3_SECRET_ACCESS_KEY: '',
    };

    expect(errorFor({ ...baseEnv, ...empty })).toBeUndefined();
    expect(errorFor({ ...baseEnv, ...empty, TRANSFORM_STORAGE_DRIVER: 's3' })).toContain(
      '"S3_BUCKET" is required',
    );
  });

  it.each([
    ['TRANSFORM_STORAGE_DRIVER', 'ftp'],
    ['TRANSFORM_FILE_RETENTION_DAYS', '0'],
    ['TRANSFORM_FILE_RETENTION_DAYS', '3651'],
    ['TRANSFORM_STORAGE_WORKER_INTERVAL_MS', '999'],
  ])('rejects %s=%s', (key, value) => {
    expect(errorFor({ ...baseEnv, [key]: value })).toContain(`"${key}" must be`);
  });

  it('requires PUBLIC_API_BASE_URL in production, and it must be https there', () => {
    const production = {
      ...baseEnv,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://app.example.com',
    };
    expect(errorFor(production)).toBe('"PUBLIC_API_BASE_URL" is required');
    expect(errorFor({ ...production, PUBLIC_API_BASE_URL: 'http://api.example.com' })).toContain(
      'PUBLIC_API_BASE_URL',
    );
    expect(
      errorFor({ ...production, PUBLIC_API_BASE_URL: 'https://api.example.com' }),
    ).toBeUndefined();
  });

  it.each(['http://localhost:3007/', 'http://localhost:3007?x=1', 'ftp://host', 'localhost:3007'])(
    'rejects PUBLIC_API_BASE_URL=%s',
    (url) => {
      expect(errorFor({ ...baseEnv, PUBLIC_API_BASE_URL: url })).toContain('PUBLIC_API_BASE_URL');
    },
  );

  it.each(['0', '-1', '1.5', 'many'])('rejects THROTTLE_USER_READ_OWN_LIMIT=%s', (limit) => {
    expect(errorFor({ ...baseEnv, THROTTLE_USER_READ_OWN_LIMIT: limit })).toContain(
      'THROTTLE_USER_READ_OWN_LIMIT',
    );
  });

  it.each([
    ['THROTTLE_USER_UPDATE_LIMIT', '0'],
    ['THROTTLE_USER_UPDATE_LIMIT', '2.5'],
    ['THROTTLE_USER_UPDATE_TTL', '-1'],
    ['THROTTLE_USER_UPDATE_TTL', 'hour'],
    ['HTTP_REQUEST_TIMEOUT_MS', '59999'],
    ['POSTGRES_CONNECT_TIMEOUT_MS', '0'],
    ['POSTGRES_STATEMENT_TIMEOUT_MS', '-1'],
    ['POSTGRES_LOCK_TIMEOUT_MS', '500.5'],
    ['POSTGRES_LOCK_TIMEOUT_MS', '15000'],
    // The default lock timeout (5000) is compared too.
    ['POSTGRES_STATEMENT_TIMEOUT_MS', '4000'],
    ['POSTGRES_IDLE_TX_TIMEOUT_MS', '0'],
    ['THROTTLE_USER_LIST_TTL', '0'],
    ['THROTTLE_USER_LIST_LIMIT', '0'],
    ['THROTTLE_USER_LIST_IP_LIMIT', '1.5'],
  ])('rejects %s=%s', (key, value) => {
    expect(errorFor({ ...baseEnv, [key]: value })).toContain(key);
  });

  it('requires CORS_ORIGINS in production', () => {
    expect(errorFor({ ...baseEnv, NODE_ENV: 'production' })).toBe('"CORS_ORIGINS" is required');
    expect(
      errorFor({
        ...baseEnv,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://app.example.com',
        PUBLIC_API_BASE_URL: 'https://api.example.com',
      }),
    ).toBeUndefined();
  });

  describe.each(['POSTGRES_SYNCHRONIZE', 'POSTGRES_LOGGING'])('%s=true', (key) => {
    const production = {
      ...baseEnv,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://app.example.com',
      PUBLIC_API_BASE_URL: 'https://api.example.com',
    };

    it('stops the start in production, where false is fine', () => {
      expect(errorFor({ ...production, [key]: 'true' })).toContain(`"${key}"`);
      expect(errorFor({ ...production, [key]: 'false' })).toBeUndefined();
    });

    it('is allowed in development', () => {
      expect(errorFor({ ...baseEnv, NODE_ENV: 'development', [key]: 'true' })).toBeUndefined();
    });
  });

  it.each(
    ['GLOBAL', 'REGISTER', 'RESEND', 'CONFIRM', 'LOGIN', 'REFRESH', 'DELETION_STATUS'].flatMap(
      (name) => [`THROTTLE_${name}_TTL`, `THROTTLE_${name}_LIMIT`],
    ),
  )('rejects %s=0', (key) => {
    expect(errorFor({ ...baseEnv, [key]: '0' })).toContain(`"${key}"`);
  });

  it.each(['-1', '1.5'])('rejects THROTTLE_LOGIN_LIMIT=%s', (limit) => {
    expect(errorFor({ ...baseEnv, THROTTLE_LOGIN_LIMIT: limit })).toContain('THROTTLE_LOGIN_LIMIT');
  });

  it('accepts a list of origins', () => {
    expect(
      errorFor({ ...baseEnv, CORS_ORIGINS: 'https://app.example.com, http://localhost:4200' }),
    ).toBeUndefined();
  });

  it.each(['*', 'https://app.example.com/', 'app.example.com', ','])(
    'rejects CORS_ORIGINS containing %s (fails at startup, not silently)',
    (origin) => {
      expect(errorFor({ ...baseEnv, CORS_ORIGINS: origin })).toContain('CORS_ORIGINS');
    },
  );

  it.each([
    'COOKIE_SECRET',
    'POSTGRES_HOST',
    'CONFIRMATION_HMAC_SECRET',
    'REGISTRATION_CONFIRM_URL',
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_FROM',
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'AUDIT_HMAC_KEY',
    'JWT_ISSUER',
    'JWT_AUDIENCE',
    'EMAIL_CHANGE_HMAC_KEY',
    'EMAIL_CHANGE_CONFIRM_URL',
    'DELETION_CHALLENGE_HMAC_KEY',
    'DELETION_CONFIRM_URL',
    'USER_LIST_CURSOR_ACTIVE_KEY_ID',
    'USER_LIST_CURSOR_HMAC_KEYS',
  ] as const)('rejects a missing required variable %s', (key) => {
    expect(errorFor(without(key))).toContain(key);
  });

  it('rejects a cookie secret shorter than 32 characters', () => {
    expect(errorFor({ ...baseEnv, COOKIE_SECRET: 'c'.repeat(31) })).toContain('COOKIE_SECRET');
  });

  it('rejects an HMAC secret shorter than 32 characters', () => {
    expect(errorFor({ ...baseEnv, CONFIRMATION_HMAC_SECRET: 'a'.repeat(31) })).toContain(
      'CONFIRMATION_HMAC_SECRET',
    );
  });

  it.each([
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'AUDIT_HMAC_KEY',
    'LOGIN_CHALLENGE_HMAC_KEY',
    'EMAIL_CHANGE_HMAC_KEY',
    'DELETION_CHALLENGE_HMAC_KEY',
  ] as const)('rejects %s shorter than 32 bytes or empty', (key) => {
    expect(errorFor({ ...baseEnv, [key]: 'k'.repeat(31) })).toContain(
      `"${key}" must be at least 32 bytes`,
    );
    expect(errorFor({ ...baseEnv, [key]: '' })).toContain(key);
  });

  it('counts bytes, not characters: 16 two-byte chars are 32 bytes', () => {
    expect(errorFor({ ...baseEnv, JWT_ACCESS_SECRET: 'я'.repeat(16) })).toBeUndefined();
  });

  it.each([
    ['JWT_REFRESH_SECRET', 'JWT_ACCESS_SECRET'],
    ['JWT_ACCESS_SECRET', 'CONFIRMATION_HMAC_SECRET'],
    ['AUDIT_HMAC_KEY', 'JWT_REFRESH_SECRET'],
    ['AUDIT_HMAC_KEY', 'COOKIE_SECRET'],
    ['LOGIN_CHALLENGE_HMAC_KEY', 'AUDIT_HMAC_KEY'],
    ['LOGIN_CHALLENGE_HMAC_KEY', 'CONFIRMATION_HMAC_SECRET'],
    ['LOGIN_CHALLENGE_HMAC_KEY', 'JWT_ACCESS_SECRET'],
    ['EMAIL_CHANGE_HMAC_KEY', 'LOGIN_CHALLENGE_HMAC_KEY'],
    ['EMAIL_CHANGE_HMAC_KEY', 'CONFIRMATION_HMAC_SECRET'],
    ['EMAIL_CHANGE_HMAC_KEY', 'JWT_REFRESH_SECRET'],
    ['EMAIL_CHANGE_HMAC_KEY', 'COOKIE_SECRET'],
    ['EMAIL_CHANGE_HMAC_KEY', 'JWT_ACCESS_SECRET'],
    ['EMAIL_CHANGE_HMAC_KEY', 'AUDIT_HMAC_KEY'],
    ['DELETION_CHALLENGE_HMAC_KEY', 'JWT_ACCESS_SECRET'],
    ['DELETION_CHALLENGE_HMAC_KEY', 'JWT_REFRESH_SECRET'],
    ['DELETION_CHALLENGE_HMAC_KEY', 'AUDIT_HMAC_KEY'],
    ['DELETION_CHALLENGE_HMAC_KEY', 'CONFIRMATION_HMAC_SECRET'],
    ['DELETION_CHALLENGE_HMAC_KEY', 'LOGIN_CHALLENGE_HMAC_KEY'],
    ['DELETION_CHALLENGE_HMAC_KEY', 'EMAIL_CHANGE_HMAC_KEY'],
    ['DELETION_CHALLENGE_HMAC_KEY', 'COOKIE_SECRET'],
  ] as const)('rejects %s equal to %s (one shared key is forbidden)', (key, other) => {
    expect(errorFor({ ...baseEnv, [key]: baseEnv[other] })).toContain(`"${key}" must differ from`);
  });

  it('rejects a bad cursor key ring without printing it', () => {
    const error = errorFor({ ...baseEnv, USER_LIST_CURSOR_HMAC_KEYS: 'current:private-value' });

    expect(error).toContain('"USER_LIST_CURSOR_HMAC_KEYS" key 1 must be at least 32 bytes');
    expect(error).not.toContain('private-value');
  });

  it('rejects a cursor key ring without the active key', () => {
    expect(errorFor({ ...baseEnv, USER_LIST_CURSOR_ACTIVE_KEY_ID: 'next' })).toContain(
      'has no key with the active kid',
    );
  });

  it.each([
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'AUDIT_HMAC_KEY',
    'CONFIRMATION_HMAC_SECRET',
    'LOGIN_CHALLENGE_HMAC_KEY',
    'EMAIL_CHANGE_HMAC_KEY',
    'DELETION_CHALLENGE_HMAC_KEY',
    'COOKIE_SECRET',
  ] as const)('rejects a cursor key equal to %s, also when it is not the active one', (other) => {
    const keys = `current:${'n'.repeat(32)},old:${baseEnv[other]}`;
    const error = errorFor({ ...baseEnv, USER_LIST_CURSOR_HMAC_KEYS: keys });

    expect(error).toContain('"USER_LIST_CURSOR_HMAC_KEYS" must differ from');
    expect(error).not.toContain(baseEnv[other]);
  });

  it.each(['none', 'strict'])('accepts AUTH_COOKIE_SAME_SITE=%s', (value) => {
    expect(errorFor({ ...baseEnv, AUTH_COOKIE_SAME_SITE: value })).toBeUndefined();
  });

  it('rejects AUTH_COOKIE_SAME_SITE=lax', () => {
    expect(errorFor({ ...baseEnv, AUTH_COOKIE_SAME_SITE: 'lax' })).toContain(
      'AUTH_COOKIE_SAME_SITE',
    );
  });

  it('rejects an unknown confirmation method', () => {
    expect(errorFor({ ...baseEnv, REGISTRATION_CONFIRMATION_METHOD: 'sms' })).toContain(
      'REGISTRATION_CONFIRMATION_METHOD',
    );
    expect(errorFor({ ...baseEnv, EMAIL_CHANGE_METHOD: 'sms' })).toContain('EMAIL_CHANGE_METHOD');
    expect(errorFor({ ...baseEnv, DELETION_CONFIRMATION_METHOD: 'sms' })).toContain(
      'DELETION_CONFIRMATION_METHOD',
    );
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,hi',
    'ftp://example.com/confirm',
    'http://localhost:5174/#/confirm-email',
  ])('rejects REGISTRATION_CONFIRM_URL with a non-web scheme or a fragment: %s', (url) => {
    expect(errorFor({ ...baseEnv, REGISTRATION_CONFIRM_URL: url })).toContain(
      'REGISTRATION_CONFIRM_URL',
    );
  });

  it.each(['', '1', '10.0.0.0/8'])('accepts TRUST_PROXY=%j', (value) => {
    expect(errorFor({ ...baseEnv, TRUST_PROXY: value })).toBeUndefined();
  });

  it.each(['true', '0', 'nginx'])(
    'rejects TRUST_PROXY=%s (trusting every client would let it fake its IP)',
    (value) => {
      expect(errorFor({ ...baseEnv, TRUST_PROXY: value })).toContain('TRUST_PROXY');
    },
  );

  it('accepts empty SMTP credentials (no auth, as with Mailpit)', () => {
    expect(errorFor({ ...baseEnv, SMTP_USER: '', SMTP_PASSWORD: '' })).toBeUndefined();
  });

  it('accepts magic_link as the confirmation method', () => {
    expect(
      errorFor({ ...baseEnv, REGISTRATION_CONFIRMATION_METHOD: 'magic_link' }),
    ).toBeUndefined();
  });

  it('requires REDIS_URL: without the rate-limit store the app must not start', () => {
    expect(errorFor(without('REDIS_URL'))).toContain('REDIS_URL');
  });

  it.each(['redis://localhost:6380/1', 'rediss://user:pass@redis.example.com:6380'])(
    'accepts REDIS_URL=%s',
    (url) => {
      expect(errorFor({ ...baseEnv, REDIS_URL: url })).toBeUndefined();
    },
  );

  it.each(['http://localhost:6380', 'localhost:6380'])('rejects REDIS_URL=%s', (url) => {
    expect(errorFor({ ...baseEnv, REDIS_URL: url })).toContain('REDIS_URL');
  });

  it('treats an empty RBAC_BOOTSTRAP_ADMIN_USER_ID as not set', () => {
    const result = configValidationSchema.validate({
      ...baseEnv,
      RBAC_BOOTSTRAP_ADMIN_USER_ID: '',
    });

    expect(result.error).toBeUndefined();
    expect((result.value as Config).RBAC_BOOTSTRAP_ADMIN_USER_ID).toBeUndefined();
  });

  it('accepts a UUID as RBAC_BOOTSTRAP_ADMIN_USER_ID', () => {
    const id = '0b9f6c1e-3d2a-4f5b-8c7d-1e2f3a4b5c6d';
    const result = configValidationSchema.validate({
      ...baseEnv,
      RBAC_BOOTSTRAP_ADMIN_USER_ID: id,
    });

    expect(result.error).toBeUndefined();
    expect((result.value as Config).RBAC_BOOTSTRAP_ADMIN_USER_ID).toBe(id);
  });

  it('rejects a non-UUID RBAC_BOOTSTRAP_ADMIN_USER_ID', () => {
    expect(errorFor({ ...baseEnv, RBAC_BOOTSTRAP_ADMIN_USER_ID: 'admin' })).toContain(
      'RBAC_BOOTSTRAP_ADMIN_USER_ID',
    );
  });

  it.each([
    ['TRANSFORM_JSON_MAX_BYTES', '52428801'],
    ['TRANSFORM_CSV_MAX_BYTES', '0'],
    ['TRANSFORM_POOL_THREADS', '0'],
    ['TRANSFORM_POOL_THREADS', '33'],
    ['TRANSFORM_POOL_QUEUE', '-1'],
    ['TRANSFORM_WORKER_MEMORY_MB', '255'],
    ['TRANSFORM_PNG_MAX_BYTES', '52428801'],
    ['TRANSFORM_JPEG_MAX_BYTES', '0'],
    ['TRANSFORM_SVG_MAX_BYTES', '0'],
    ['TRANSFORM_SVG_MAX_BYTES', '52428801'],
    ['TRANSFORM_IMAGE_PROCESSES', '0'],
    ['TRANSFORM_IMAGE_PROCESSES', '33'],
    ['TRANSFORM_IMAGE_QUEUE', '-1'],
    ['TRANSFORM_USER_CONCURRENCY', '0'],
    ['TRANSFORM_USER_CONCURRENCY', '33'],
    ['THROTTLE_HISTORY_TTL', '0'],
    ['THROTTLE_HISTORY_LIMIT', '1.5'],
    ['TRANSFORM_HISTORY_RETENTION_DAYS', '0'],
    ['TRANSFORM_HISTORY_RETENTION_DAYS', '3651'],
    ['TRANSFORM_RETENTION_ENABLED', 'maybe'],
    ['TRANSFORM_RETENTION_INTERVAL_MS', '999'],
  ])('rejects %s=%s', (key, value) => {
    expect(errorFor({ ...baseEnv, [key]: value })).toContain(key);
  });

  describe('password hash cost', () => {
    const development = { ...baseEnv, NODE_ENV: 'development' };

    it("argon2's own cost by default", () => {
      expect(configValidationSchema.validate(development).value).toMatchObject({
        PASSWORD_HASH_MEMORY_KIB: 65536,
        PASSWORD_HASH_TIME_COST: 3,
      });
    });

    it.each([
      ['PASSWORD_HASH_MEMORY_KIB', '19456', '19455'],
      ['PASSWORD_HASH_TIME_COST', '2', '1'],
    ])('%s: OWASP minimum %s outside tests, %s stops the start', (key, minimum, below) => {
      expect(errorFor({ ...development, [key]: minimum })).toBeUndefined();
      expect(errorFor({ ...development, [key]: below })).toContain(key);
      expect(
        errorFor({
          ...development,
          NODE_ENV: 'production',
          CORS_ORIGINS: 'https://app.example.com',
          PUBLIC_API_BASE_URL: 'https://api.example.com',
          [key]: below,
        }),
      ).toContain(key);
    });

    it.each([
      ['PASSWORD_HASH_MEMORY_KIB', '1024', '1023'],
      ['PASSWORD_HASH_TIME_COST', '1', '0'],
    ])('%s: down to %s under NODE_ENV=test, not %s', (key, minimum, below) => {
      expect(errorFor({ ...baseEnv, [key]: minimum })).toBeUndefined();
      expect(errorFor({ ...baseEnv, [key]: below })).toContain(key);
    });
  });

  it('attempt retention: 30 days once a day by default', () => {
    expect(configValidationSchema.validate(baseEnv).value).toMatchObject({
      CHALLENGE_RETENTION_DAYS: 30,
      CHALLENGE_RETENTION_ENABLED: true,
      CHALLENGE_RETENTION_INTERVAL_MS: 86400000,
    });
  });

  it.each([
    ['CHALLENGE_RETENTION_DAYS', '1', true],
    ['CHALLENGE_RETENTION_DAYS', '3650', true],
    ['CHALLENGE_RETENTION_DAYS', '0', false],
    ['CHALLENGE_RETENTION_DAYS', '3651', false],
    ['CHALLENGE_RETENTION_DAYS', '1.5', false],
    ['CHALLENGE_RETENTION_ENABLED', 'maybe', false],
    ['CHALLENGE_RETENTION_INTERVAL_MS', '1000', true],
    ['CHALLENGE_RETENTION_INTERVAL_MS', '2147483647', true],
    ['CHALLENGE_RETENTION_INTERVAL_MS', '999', false],
    ['CHALLENGE_RETENTION_INTERVAL_MS', '2147483648', false],
  ])('%s=%s is valid: %s', (key, value, valid) => {
    const error = errorFor({ ...baseEnv, [key]: value });
    if (valid) expect(error).toBeUndefined();
    else expect(error).toContain(key);
  });
});

describe('configValidationSchema: S3 storage', () => {
  const s3 = { S3_BUCKET: 'files', S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'secret' };

  it('needs no S3 settings while both drivers are local', () => {
    const result = configValidationSchema.validate(baseEnv);

    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({
      TRANSFORM_STORAGE_DRIVER: 'local',
      USERS_PHOTO_STORAGE_DRIVER: 'local',
      S3_REGION: 'us-east-1',
      S3_FORCE_PATH_STYLE: false,
      S3_REQUEST_TIMEOUT_MS: 10000,
    });
  });

  it.each(['TRANSFORM_STORAGE_DRIVER', 'USERS_PHOTO_STORAGE_DRIVER'])(
    '%s=s3 requires the bucket; the keys may be left to the server role',
    (driver) => {
      expect(errorFor({ ...baseEnv, ...s3, [driver]: 's3' })).toBeUndefined();
      expect(errorFor({ ...baseEnv, S3_BUCKET: 'files', [driver]: 's3' })).toBeUndefined();
      expect(errorFor({ ...baseEnv, [driver]: 's3' })).toContain('"S3_BUCKET" is required');
    },
  );

  it.each(['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])('rejects %s without its pair', (key) => {
    expect(errorFor({ ...baseEnv, [key]: 'value' })).toContain(key);
  });

  it.each([
    ['TRANSFORM_STORAGE_DRIVER', 'ftp'],
    ['USERS_PHOTO_STORAGE_DRIVER', 'ftp'],
    ['S3_REQUEST_TIMEOUT_MS', '0'],
    ['S3_REQUEST_TIMEOUT_MS', '60001'],
    ['S3_ENDPOINT', 'localhost:9100'],
  ])('rejects %s=%s', (key, value) => {
    expect(errorFor({ ...baseEnv, ...s3, [key]: value })).toContain(`"${key}"`);
  });
});
