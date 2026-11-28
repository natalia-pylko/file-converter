import { NestFactory } from '@nestjs/core';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { initializeTransactionalContext, StorageDriver } from 'typeorm-transactional';

import { AppModule } from './core/app/app.module';
import { configureApp } from '@/core/app/configure-app';
import { createFastifyAdapter } from '@/core/app/create-fastify-adapter';
import { ConfigService } from '@/core/config/config.service';
import { createAppLogger } from '@/core/logging/create-app-logger';

async function bootstrap() {
  initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });

  // Buffer startup logs until the configured logger (JSON in production) is set.
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, createFastifyAdapter(), {
    bufferLogs: true,
  });

  const configService = app.get(ConfigService);
  app.useLogger(createAppLogger(configService.get('NODE_ENV')));

  await configureApp(app);

  await app.listen(configService.get('PORT'));
}

void bootstrap();
