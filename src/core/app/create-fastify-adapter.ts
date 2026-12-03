import { IncomingMessage } from 'node:http';

import { FastifyAdapter } from '@nestjs/platform-fastify';

import { isValidTrustProxy, parseTrustProxy } from '@/core/config/trust-proxy';
import { REQUEST_ID_HEADER, resolveRequestId } from '@/core/http/request-id';

export interface FastifyAdapterOptions {
  /** `TRUST_PROXY` format; defaults to the env value. */
  trustProxy?: string;
}

/**
 * The HTTP adapter for main.ts and e2e tests.
 * Fastify gives every request an id (`request.id`); we take it from X-Request-Id or generate one.
 * TRUST_PROXY is checked here: Nest reports Joi errors only after the adapter is built.
 */
export function createFastifyAdapter(options: FastifyAdapterOptions = {}): FastifyAdapter {
  const trustProxy = options.trustProxy ?? process.env.TRUST_PROXY ?? '';
  if (!isValidTrustProxy(trustProxy)) {
    throw new Error(`Invalid TRUST_PROXY: "${trustProxy}"`);
  }

  return new FastifyAdapter({
    requestIdHeader: false,
    genReqId: (req: IncomingMessage) => resolveRequestId(req.headers[REQUEST_ID_HEADER]),
    trustProxy: parseTrustProxy(trustProxy),
  });
}
