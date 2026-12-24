import { ValidationPipe } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import compression from '@fastify/compress';
import fastifyCookie from '@fastify/cookie';
import multipart from '@fastify/multipart';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';
import { CSRF_HEADER } from '@/core/http/csrf/csrf-check';
import { MULTIPART_LIMITS } from '@/core/http/request/multipart.constants';
import { REQUEST_ID_HEADER } from '@/core/http/request/request-id';
import { registerRequestLogging } from '@/core/http/request/request-logging';
import { registerSecurityHeaders } from '@/core/http/request/security-headers';
import { registerStrictJsonParser } from '@/core/http/request/strict-json-parser';
import { setupOpenApi } from '@/core/openapi/setup-openapi';
import { RETRY_AFTER_HEADERS } from '@/core/throttler/retry-after-headers.constants';

/** Shared by main.ts and e2e, so tests run the same setup as production. Call before init/listen. */
export async function configureApp(app: NestFastifyApplication): Promise<void> {
  const configService = app.get(ConfigService);

  // A client that sends its request too slowly gets 408; the handler's own time is not limited.
  app.getHttpServer().requestTimeout = configService.get('HTTP_REQUEST_TIMEOUT_MS');

  // First, so the request id and access log cover everything after it.
  registerRequestLogging(app);
  registerSecurityHeaders(app, configService.get('NODE_ENV'));

  registerStrictJsonParser(app.getHttpAdapter());

  await app.register(compression);

  await app.register(fastifyCookie, {
    secret: configService.get('COOKIE_SECRET'),
  });

  // Parses only when a handler asks (`request.parts()`); a file over the limit throws instead of being cut.
  await app.register(multipart, { limits: MULTIPART_LIMITS, throwFileSizeLimit: true });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      // Runs class-transformer, so DTO @Transform (e.g. email normalization) is applied.
      transform: true,
    }),
  );

  app.enableCors({
    origin: parseCorsOrigins(configService.get('CORS_ORIGINS')),
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
    allowedHeaders: [
      'content-type',
      CSRF_HEADER,
      REQUEST_ID_HEADER,
      'idempotency-key',
      'deletion-receipt',
    ],
    // Browser code sees no other headers: the id for a bug report, a converted file, when to retry.
    exposedHeaders: [
      REQUEST_ID_HEADER,
      'content-disposition',
      'x-transformation-id',
      'x-save-status',
      ...RETRY_AFTER_HEADERS,
    ],
    preflightContinue: false,
    optionsSuccessStatus: 204,
  });

  setupOpenApi(app, configService.get('NODE_ENV'));
}
