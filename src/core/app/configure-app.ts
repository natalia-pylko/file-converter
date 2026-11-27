import { ValidationPipe } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import compression from '@fastify/compress';
import fastifyCookie from '@fastify/cookie';

import { ConfigService } from '@/core/config/config.service';

/**
 * Global app setup shared by `main.ts` and the e2e tests,
 * so tests exercise the same pipes, plugins and CORS as production.
 */
export async function configureApp(app: NestFastifyApplication): Promise<void> {
  const configService = app.get(ConfigService);

  await app.register(compression);

  await app.register(fastifyCookie, {
    secret: configService.get('COOKIE_SECRET'),
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      // Runs class-transformer, so DTO @Transform (e.g. email normalization) is applied.
      transform: true,
    }),
  );

  app.enableCors({
    origin: ['http://localhost:5174', 'http://localhost:4200', 'http://localhost:8080'],
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
    preflightContinue: false,
    optionsSuccessStatus: 204,
  });
}
