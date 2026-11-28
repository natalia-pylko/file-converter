import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { REQUEST_ID_HEADER } from './request-id';

/** Path without the query string: queries may carry tokens and are noise in logs. */
export function pathOf(url: string): string {
  return url.split('?')[0];
}

/** One access-log line per request: `GET /health 200 3ms reqId=…`. */
export function formatAccessLine(
  method: string,
  url: string,
  status: number,
  durationMs: number,
  requestId: string,
): string {
  return `${method} ${pathOf(url)} ${status} ${Math.round(durationMs)}ms reqId=${requestId}`;
}

/**
 * Fastify hooks (not Nest middleware) because they also run for unknown routes (404)
 * and Fastify measures the duration itself (`reply.elapsedTime`).
 * Must be called before `app.init()` / `app.listen()`.
 */
export function registerRequestLogging(app: NestFastifyApplication): void {
  const logger = new Logger('HTTP');
  const fastify = app.getHttpAdapter().getInstance();

  // Every response, including errors and 404, carries the id the logs use.
  fastify.addHook('onRequest', (request, reply, done) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
    done();
  });

  fastify.addHook('onResponse', (request, reply, done) => {
    logger.log(
      formatAccessLine(
        request.method,
        request.url,
        reply.statusCode,
        reply.elapsedTime,
        request.id,
      ),
    );
    done();
  });
}
