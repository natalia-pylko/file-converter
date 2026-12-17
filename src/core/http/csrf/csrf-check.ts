import { Injectable, Logger } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';

import { CsrfRejectedException } from './csrf-rejected.exception';

export const CSRF_HEADER = 'x-csrf-protection';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type CsrfRejectReason = 'untrusted_origin' | 'missing_header' | 'cross_site_without_origin';

/** Course 1.3.3: a state-changing request from another origin needs a trusted Origin and the header. */
@Injectable()
export class CsrfCheck {
  private readonly logger = new Logger('Csrf');
  private readonly trustedOrigins: Set<string>;

  constructor(config: ConfigService) {
    this.trustedOrigins = new Set(parseCorsOrigins(config.get('CORS_ORIGINS')));
  }

  assert(request: FastifyRequest, actorUserId?: string): void {
    const origin = request.headers.origin?.toLowerCase();
    if (SAFE_METHODS.has(request.method) || origin === ownOrigin(request)) {
      return;
    }

    const reason = origin
      ? this.rejectReason(origin, request.headers[CSRF_HEADER])
      : rejectWithoutOrigin(request.headers['sec-fetch-site']);
    if (!reason) {
      return;
    }
    this.logger.warn({
      message: `CSRF rejected: ${reason}`,
      event: 'csrf_rejected',
      reason,
      origin,
      ...(actorUserId && { actorUserId }),
    });
    throw new CsrfRejectedException();
  }

  private rejectReason(origin: string, header: unknown): CsrfRejectReason | null {
    if (!this.trustedOrigins.has(origin)) {
      return 'untrusted_origin';
    }
    return header === '1' ? null : 'missing_header';
  }
}

/** No Origin: curl and server clients pass; a browser saying cross-site lost it on the way (decision 7). */
const rejectWithoutOrigin = (secFetchSite: unknown): CsrfRejectReason | null =>
  secFetchSite === 'cross-site' ? 'cross_site_without_origin' : null;

// protocol and host honour TRUST_PROXY, so behind a proxy this is the public origin.
const ownOrigin = (request: FastifyRequest): string =>
  `${request.protocol}://${request.host}`.toLowerCase();
