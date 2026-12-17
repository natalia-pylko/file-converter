import { Test } from '@nestjs/testing';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { AppModule } from '@/core/app/app.module';
import { configureApp } from '@/core/app/configure-app';
import { createFastifyAdapter } from '@/core/app/create-fastify-adapter';

/** A provider to replace in the test app, e.g. MailService → FakeMailService. */
export interface ProviderOverride {
  provide: unknown;
  useValue: unknown;
}

/** Builds the full app the same way main.ts does, ready for `app.inject()`. */
export async function createTestApp(
  options: { overrides?: ProviderOverride[]; trustProxy?: string } = {},
): Promise<NestFastifyApplication> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  for (const { provide, useValue } of options.overrides ?? []) {
    builder.overrideProvider(provide).useValue(useValue);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter({ trustProxy: options.trustProxy }),
  );
  await configureApp(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return app;
}
