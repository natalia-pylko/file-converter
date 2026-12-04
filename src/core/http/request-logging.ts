import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { LogEvent } from '@/core/logging/log-event';
import { requestContext } from '@/core/logging/request-context';

import { REQUEST_ID_HEADER } from './request-id';

/** Path without the query string: queries may carry tokens and are noise in logs. */
export function pathOf(url: string): string {
  return url.split('?')[0];
}

/** One access-log event per request, e.g. `GET /health 200 3ms reqId=…`. */
export function accessEvent(
  method: string,
  url: string,
  status: number,
  elapsedMs: number,
  requestId: string,
): LogEvent {
  const path = pathOf(url);
  const durationMs = Math.round(elapsedMs);

  return {
    message: `${method} ${path} ${status} ${durationMs}ms reqId=${requestId}`,
    method,
    path,
    status,
    durationMs,
    requestId,
  };
}

/** Fastify hooks, not Nest middleware: they also run for 404 and Fastify measures the duration. */
export function registerRequestLogging(app: NestFastifyApplication): void {
  const logger = new Logger('HTTP');
  const fastify = app.getHttpAdapter().getInstance();

  // Every response, including errors and 404, carries the id the logs use.
  fastify.addHook('onRequest', (request, reply, done) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
    done();
  });

  // preHandler, not onRequest: the body is parsed by then, and stream events would lose the context.
  // Guards, pipes, the handler and services run inside `done`, so their logs get the request id.
  fastify.addHook('preHandler', (request, reply, done) => {
    requestContext.run({ requestId: request.id }, done);
  });

  fastify.addHook('onResponse', (request, reply, done) => {
    logger.log(
      accessEvent(request.method, request.url, reply.statusCode, reply.elapsedTime, request.id),
    );
    done();
  });
}
