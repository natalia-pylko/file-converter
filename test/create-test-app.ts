import { Test } from '@nestjs/testing';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { AppModule } from '@/core/app/app.module';
import { configureApp } from '@/core/app/configure-app';
import { createFastifyAdapter } from '@/core/app/create-fastify-adapter';

/** Builds the full app the same way main.ts does, ready for `app.inject()`. */
export async function createTestApp(): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter());
  await configureApp(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return app;
}
