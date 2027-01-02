import { NestFastifyApplication } from '@nestjs/platform-fastify';

import type { Config } from '@/core/config/config.types';

const ONE_YEAR_SECONDS = 31_536_000;

/** Defaults set before the handler, so a route may replace them (a photo is cached by the browser). */
export function registerSecurityHeaders(
  app: NestFastifyApplication,
  nodeEnv: Config['NODE_ENV'],
): void {
  // onRequest: errors and an unknown route get them too.
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (_request, reply, done) => {
      void reply.header('X-Content-Type-Options', 'nosniff');
      void reply.header('Cache-Control', 'no-store');
      if (nodeEnv === 'production') {
        void reply.header('Strict-Transport-Security', `max-age=${ONE_YEAR_SECONDS}`);
      }
      done();
    });
}
