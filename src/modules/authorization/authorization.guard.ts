import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';

import { readRouteAccess } from '@/core/access/read-route-access';
import type { PermissionRequirement, RouteHandler } from '@/core/access/route-access.types';
import { ConfigService } from '@/core/config/config.service';
import { DatabaseEndpoint, isDatabaseUnavailable } from '@/core/database/postgres-errors';
import { CsrfCheck } from '@/core/http/csrf/csrf-check';
import { SessionService } from '@/modules/auth/session/session.service';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import { AuthorizationAudit } from './authorization-audit';
import {
  AuthorizationDecision,
  AuthorizationPolicy,
  PolicyUnavailableError,
} from '../../core/access/authorization-policy';
import {
  AuthorizationUnavailableException,
  PermissionDeniedException,
  ReceiptRequiredException,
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
  private readonly db: DatabaseEndpoint;

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly cookies: AuthCookies,
    private readonly csrf: CsrfCheck,
    private readonly policy: AuthorizationPolicy,
    private readonly audit: AuthorizationAudit,
    config: ConfigService,
  ) {
    this.db = { host: config.get('POSTGRES_HOST'), port: config.get('POSTGRES_PORT') };
  }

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
        if (hasValue(request.headers[access.header])) {
          this.csrf.assert(request);
          return true;
        }
        if (!access.requirement) {
          throw new ReceiptRequiredException();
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
      // The users table is down: HttpExceptionFilter answers 503. Other errors are bugs (500), not 'users'.
      if (!(error instanceof HttpException) && isDatabaseUnavailable(error, this.db)) {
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
      // Course 1.3.6: whatever the policy failure, the answer is 503 with a category, never allow.
      if (error instanceof PolicyUnavailableError) {
        this.audit.unavailable(error.dependency, operation, actorUserId);
      } else {
        const bug = error instanceof Error ? error : new Error(String(error));
        this.audit.unavailable('policy', operation, actorUserId, bug);
      }
      throw new AuthorizationUnavailableException({ cause: error });
    }
  }
}

// An empty header is no receipt: it must not skip the session and the policy.
const hasValue = (value: string | string[] | undefined): boolean =>
  Array.isArray(value) ? value.some((v) => v.trim() !== '') : (value ?? '').trim() !== '';
