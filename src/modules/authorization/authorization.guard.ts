import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';

import { readRouteAccess } from '@/core/access/read-route-access';
import type { PermissionRequirement, RouteHandler } from '@/core/access/route-access.types';
import { CsrfCheck } from '@/core/http/csrf-check';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { SessionService } from '@/modules/auth/session/session.service';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import { AuthorizationAudit } from './authorization-audit';
import {
  AuthorizationDecision,
  AuthorizationPolicy,
  PolicyUnavailableError,
} from './authorization-policy';
import {
  AuthorizationUnavailableException,
  PermissionDeniedException,
} from './authorization.exceptions';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by AuthorizationGuard on protected routes; no roles (course 1.3.6). */
    userId?: string;
  }
}

/** Course 2.1.2, 1.3.1: access → active user → CSRF → policy, in this order, for every route. */
@Injectable()
export class AuthorizationGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly cookies: AuthCookies,
    private readonly csrf: CsrfCheck,
    private readonly policy: AuthorizationPolicy,
    private readonly audit: AuthorizationAudit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const handler = context.getHandler() as RouteHandler;
    const operation = `${context.getClass().name}.${handler.name}`;
    const access = readRouteAccess(this.reflector, handler);

    switch (access.kind) {
      case 'invalid':
        this.audit.unavailable('route_configuration', operation);
        throw new AuthorizationUnavailableException();
      case 'public':
        // The access cookie is not even read: a stale one can't break login or refresh.
        this.csrf.assert(request);
        return true;
      case 'receipt':
        if (request.headers[access.header] !== undefined) {
          this.csrf.assert(request);
          return true;
        }
        if (!access.requirement) {
          throw new InvalidSessionException();
        }
        return this.authorize(request, operation, access.requirement);
      case 'protected':
        return this.authorize(request, operation, access.requirement);
    }
  }

  private async authorize(
    request: FastifyRequest,
    operation: string,
    { permission, action, critical = false }: PermissionRequirement,
  ): Promise<true> {
    const actorUserId = await this.authenticate(request, operation);
    request.userId = actorUserId;
    // After the identity: a cross-origin call without a session is 401, not 403.
    this.csrf.assert(request, actorUserId);

    const { allowed, policyVersion } = await this.decide(
      actorUserId,
      operation,
      permission,
      action,
    );
    const fields = { actorUserId, operation, permission, action, policyVersion };
    if (!allowed) {
      this.audit.denied('permission_denied', fields);
      throw new PermissionDeniedException();
    }
    this.audit.granted(fields, critical);
    return true;
  }

  private async authenticate(request: FastifyRequest, operation: string): Promise<string> {
    try {
      return await this.sessions.authenticate(this.cookies.read(request, 'access'), 'access');
    } catch (error) {
      // Not a 401: the user could not be read. HttpExceptionFilter turns a DB outage into 503.
      if (!(error instanceof HttpException)) {
        this.audit.unavailable('users', operation);
      }
      throw error;
    }
  }

  private async decide(
    actorUserId: string,
    operation: string,
    permission: string,
    action: string,
  ): Promise<AuthorizationDecision> {
    try {
      return await this.policy.authorize(actorUserId, permission, action);
    } catch (error) {
      if (error instanceof PolicyUnavailableError) {
        this.audit.unavailable(error.dependency, operation, actorUserId);
        throw new AuthorizationUnavailableException();
      }
      throw error;
    }
  }
}
