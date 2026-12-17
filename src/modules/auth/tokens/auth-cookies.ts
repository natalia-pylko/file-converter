import type { CookieSerializeOptions } from '@fastify/cookie';
import { Injectable } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ConfigService } from '@/core/config/config.service';

import { TOKEN_TTL_SECONDS, TokenPair, TokenUse } from './token.types';

export const AUTH_COOKIE_NAMES: Record<TokenUse, string> = {
  access: 'access_token',
  refresh: 'refresh_token',
};

/** The refresh cookie is sent only to the refresh endpoint, not with every API call. */
const COOKIE_PATHS: Record<TokenUse, string> = {
  access: '/',
  refresh: '/auth/refresh',
};

/**
 * HttpOnly: JavaScript (and XSS) cannot read the tokens. Secure always: browsers treat
 * http://localhost as secure, so local dev still works. No Domain: host-only cookies.
 */
@Injectable()
export class AuthCookies {
  private readonly sameSite: 'strict' | 'none';

  constructor(config: ConfigService) {
    this.sameSite = config.get('AUTH_COOKIE_SAME_SITE');
  }

  set(reply: FastifyReply, pair: TokenPair): void {
    this.setOne(reply, 'access', pair.accessToken);
    this.setOne(reply, 'refresh', pair.refreshToken);
  }

  /** Same Path/Secure/SameSite as on set: a cookie is only replaced by one with the same attributes. */
  clear(reply: FastifyReply): void {
    for (const use of ['access', 'refresh'] as const) {
      void reply.clearCookie(AUTH_COOKIE_NAMES[use], this.attributes(use));
    }
  }

  /** Only from the cookie: never from the body, query or another header. */
  read(request: FastifyRequest, use: TokenUse): string | undefined {
    return request.cookies[AUTH_COOKIE_NAMES[use]];
  }

  private setOne(reply: FastifyReply, use: TokenUse, token: string): void {
    void reply.setCookie(AUTH_COOKIE_NAMES[use], token, {
      ...this.attributes(use),
      maxAge: TOKEN_TTL_SECONDS[use],
    });
  }

  private attributes(use: TokenUse): CookieSerializeOptions {
    return { path: COOKIE_PATHS[use], httpOnly: true, secure: true, sameSite: this.sameSite };
  }
}
