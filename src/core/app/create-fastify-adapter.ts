import { IncomingMessage } from 'node:http';

import { FastifyAdapter } from '@nestjs/platform-fastify';

import { REQUEST_ID_HEADER, resolveRequestId } from '@/core/http/request-id';

/**
 * The HTTP adapter for main.ts and e2e tests.
 * Fastify gives every request an id (`request.id`); we take it from X-Request-Id or generate one.
 */
export function createFastifyAdapter(): FastifyAdapter {
  return new FastifyAdapter({
    requestIdHeader: false,
    genReqId: (req: IncomingMessage) => resolveRequestId(req.headers[REQUEST_ID_HEADER]),
  });
}
