import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';

import { CsrfRejectedException } from './csrf-rejected.exception';

export const CSRF_HEADER = 'x-csrf-protection';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type CsrfRejectReason = 'untrusted_origin' | 'missing_header';

/** Course 1.3.3: a state-changing request from another origin needs a trusted Origin and the header. */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly logger = new Logger('CsrfGuard');
  private readonly trustedOrigins: Set<string>;

  constructor(config: ConfigService) {
    this.trustedOrigins = new Set(parseCorsOrigins(config.get('CORS_ORIGINS')));
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const origin = request.headers.origin?.toLowerCase();
    // No Origin: not a cross-origin browser request (decision 7 in feature.md).
    if (SAFE_METHODS.has(request.method) || !origin || origin === ownOrigin(request)) {
      return true;
    }

    const reason = this.rejectReason(origin, request.headers[CSRF_HEADER]);
    if (!reason) {
      return true;
    }
    this.logger.warn({
      message: `CSRF rejected: ${reason}`,
      event: 'csrf_rejected',
      reason,
      origin,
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

// protocol and host honour TRUST_PROXY, so behind a proxy this is the public origin.
const ownOrigin = (request: FastifyRequest): string =>
  `${request.protocol}://${request.host}`.toLowerCase();
