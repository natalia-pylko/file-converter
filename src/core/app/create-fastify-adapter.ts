import { IncomingMessage } from 'node:http';

import { FastifyAdapter } from '@nestjs/platform-fastify';

import { isValidTrustProxy, parseTrustProxy } from '@/core/config/trust-proxy';
import { REQUEST_ID_HEADER, resolveRequestId } from '@/core/http/request/request-id';

/** Above every id format of the API, so a too long id is a validation error, not an unknown route. */
const MAX_PARAM_LENGTH = 256;

export interface FastifyAdapterOptions {
  /** `TRUST_PROXY` format; defaults to the env value. */
  trustProxy?: string;
}

/** TRUST_PROXY is checked here: Nest reports Joi errors only after the adapter is built. */
export function createFastifyAdapter(options: FastifyAdapterOptions = {}): FastifyAdapter {
  const trustProxy = options.trustProxy ?? process.env.TRUST_PROXY ?? '';
  if (!isValidTrustProxy(trustProxy)) {
    throw new Error(`Invalid TRUST_PROXY: "${trustProxy}"`);
  }

  return new FastifyAdapter({
    requestIdHeader: false,
    genReqId: (req: IncomingMessage) => resolveRequestId(req.headers[REQUEST_ID_HEADER]),
    trustProxy: parseTrustProxy(trustProxy),
    // Default 100 answers 404 for a longer path param; the DTO of the route owns the id format (400 above 128).
    routerOptions: { maxParamLength: MAX_PARAM_LENGTH },
  });
}
