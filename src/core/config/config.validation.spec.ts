import { configValidationSchema } from './config.validation';

/** Minimal valid environment; tests override one variable at a time. */
const baseEnv = {
  PORT: '3007',
  NODE_ENV: 'test',
  COOKIE_SECRET: 'secret',
  POSTGRES_HOST: 'localhost',
  POSTGRES_PORT: '5433',
  POSTGRES_USER: 'postgres',
  POSTGRES_PASSWORD: 'postgres',
  POSTGRES_DB: 'app',
};

describe('configValidationSchema', () => {
  it('fills defaults for optional settings', () => {
    const result = configValidationSchema.validate(baseEnv);

    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({
      THROTTLE_REGISTER_TTL: 60000,
      THROTTLE_REGISTER_LIMIT: 5,
      CORS_ORIGINS: 'http://localhost:5174,http://localhost:4200,http://localhost:8080',
    });
  });

  it('accepts a list of origins', () => {
    const { error } = configValidationSchema.validate({
      ...baseEnv,
      CORS_ORIGINS: 'https://app.example.com, http://localhost:4200',
    });

    expect(error).toBeUndefined();
  });

  it.each(['*', 'https://app.example.com/', 'app.example.com', ','])(
    'rejects CORS_ORIGINS containing %s (fails at startup, not silently)',
    (origin) => {
      const { error } = configValidationSchema.validate({ ...baseEnv, CORS_ORIGINS: origin });

      expect(error?.message).toContain('CORS_ORIGINS');
    },
  );

  it('rejects a missing required variable', () => {
    const env: Partial<typeof baseEnv> = { ...baseEnv };
    delete env.POSTGRES_HOST;

    expect(configValidationSchema.validate(env).error?.message).toContain('POSTGRES_HOST');
  });
});
