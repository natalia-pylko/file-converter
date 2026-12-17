import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import { SessionService } from './session.service';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by AccessTokenGuard; no roles (course 1.3.6). */
    userId?: string;
  }
}

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionService,
    private readonly cookies: AuthCookies,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    request.userId = await this.sessions.authenticate(
      this.cookies.read(request, 'access'),
      'access',
    );
    return true;
  }
}
