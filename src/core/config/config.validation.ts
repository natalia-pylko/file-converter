import Joi from 'joi';

import { Config } from './config.types';
import { ORIGIN_PATTERN, parseCorsOrigins } from './cors-origins';

export const configValidationSchema = Joi.object<Config>({
  PORT: Joi.number().port().required(),
  NODE_ENV: Joi.string().valid('development', 'production', 'test').required(),

  /**
   * Cookie secret
   */
  COOKIE_SECRET: Joi.string().required(),

  /**
   * CORS: comma-separated list of trusted browser origins
   */
  CORS_ORIGINS: Joi.string()
    .optional()
    .default('http://localhost:5174,http://localhost:4200,http://localhost:8080')
    .custom((value: string, helpers) =>
      parseCorsOrigins(value).every((origin) => ORIGIN_PATTERN.test(origin))
        ? value
        : helpers.error('any.invalid'),
    ),

  /**
   * Health check options
   */
  HEALTH_CHECK_ENABLED: Joi.boolean().optional().default(false),

  /**
   * Throttler options
   */
  THROTTLE_GLOBAL_TTL: Joi.number().optional().default(10000),
  THROTTLE_GLOBAL_LIMIT: Joi.number().optional().default(10),
  THROTTLE_REGISTER_TTL: Joi.number().optional().default(60000),
  THROTTLE_REGISTER_LIMIT: Joi.number().optional().default(5),

  /**
   * PostgreSQL database options
   */
  POSTGRES_HOST: Joi.string().hostname().required(),
  POSTGRES_PORT: Joi.number().port().required(),
  POSTGRES_USER: Joi.string().required(),
  POSTGRES_PASSWORD: Joi.string().required(),
  POSTGRES_DB: Joi.string().required(),
  POSTGRES_SYNCHRONIZE: Joi.boolean().optional().default(false),
  POSTGRES_LOGGING: Joi.boolean().optional().default(false),
  POSTGRES_MIGRATIONS_RUN: Joi.boolean().optional().default(false),
});
