import { NestFactory } from '@nestjs/core';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { initializeTransactionalContext, StorageDriver } from 'typeorm-transactional';

import { AppModule } from './core/app/app.module';
import { configureApp } from '@/core/app/configure-app';
import { createFastifyAdapter } from '@/core/app/create-fastify-adapter';
import { ConfigService } from '@/core/config/config.service';
import { AppLogger } from '@/core/logging/app-logger';

async function bootstrap() {
  initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });

  // Logger is ready before startup, so DB connection retries are printed right away.
  // NODE_ENV is already in process.env: ConfigModule loaded .env when AppModule was imported.
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, createFastifyAdapter(), {
    logger: AppLogger.create(process.env.NODE_ENV),
  });

  const configService = app.get(ConfigService);

  await configureApp(app);

  // Without this SIGTERM kills the process and no shutdown hook runs (workers, DB, Redis).
  app.enableShutdownHooks();

  // All interfaces: in a container the default (localhost) is unreachable from outside.
  await app.listen(configService.get('PORT'), '0.0.0.0');
}

void bootstrap();
