import Joi from 'joi';

import { Config } from './config.types';
import { isValidCorsOrigins } from './cors-origins';
import { isValidTrustProxy } from './trust-proxy';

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
      isValidCorsOrigins(value) ? value : helpers.error('any.invalid'),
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
  THROTTLE_RESEND_TTL: Joi.number().optional().default(60000),
  THROTTLE_RESEND_LIMIT: Joi.number().optional().default(5),
  THROTTLE_CONFIRM_TTL: Joi.number().optional().default(60000),
  THROTTLE_CONFIRM_LIMIT: Joi.number().optional().default(20),

  /**
   * Proxies trusted to set X-Forwarded-For (see trust-proxy.ts)
   */
  TRUST_PROXY: Joi.string()
    .allow('')
    .optional()
    .default('')
    .custom((value: string, helpers) =>
      isValidTrustProxy(value) ? value : helpers.error('any.invalid'),
    ),

  /**
   * Registration confirmation. The secret and URL are required even when confirmation is off,
   * so turning it on never fails at the first registration.
   */
  REGISTRATION_CONFIRMATION_ENABLED: Joi.boolean().optional().default(false),
  REGISTRATION_CONFIRMATION_METHOD: Joi.string()
    .valid('otp', 'magic_link')
    .optional()
    .default('otp'),
  CONFIRMATION_HMAC_SECRET: Joi.string().min(32).required(),
  // Goes into the letter as a link: only web schemes, never javascript: or data:.
  // No '#': the token is appended as #token=…, a second fragment would break it (hash-routed SPA).
  REGISTRATION_CONFIRM_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .pattern(/^[^#]*$/, 'no fragment')
    .required(),

  /**
   * SMTP (Mailpit locally)
   */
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
