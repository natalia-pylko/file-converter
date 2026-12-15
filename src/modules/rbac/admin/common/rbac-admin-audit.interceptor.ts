import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { Observable, catchError, tap, throwError } from 'rxjs';
import { isUUID } from 'class-validator';

import { requestContext } from '@/core/logging/request-context';

import { RbacSnapshotStore } from '../../policy/rbac-snapshot.store';

import { RBAC_ENTITY } from './rbac-admin.constants';
import type { RbacEntityType } from './rbac-admin.types';

type AdminRequest = FastifyRequest<{ Params: Record<string, string> }> & { userId?: string };

/**
 * Course 1.5: every admin operation, done or rejected (400/404/409 …), in one place.
 * 401/403/503 of the guard never reach here: `AuthorizationAudit` logs them.
 */
@Injectable()
export class RbacAdminAuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger('RbacAdminAudit');

  constructor(
    private readonly reflector: Reflector,
    private readonly store: RbacSnapshotStore,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const base = {
      event: 'rbac_admin_operation',
      actorUserId: request.userId,
      operation: `${context.getClass().name}.${context.getHandler().name}`,
      entityType: this.reflector.get<RbacEntityType>(RBAC_ENTITY, context.getClass()),
    };
    const rawId = Object.entries(request.params ?? {}).find(([key]) => key.endsWith('Id'))?.[1];
    // Raw URL input (before ParseUUIDPipe): only a real id reaches the log.
    const paramId = rawId !== undefined && isUUID(rawId) ? rawId : undefined;

    return next.handle().pipe(
      tap((body) => {
        this.logger.log({
          message: `RBAC admin ${base.operation}: ok`,
          ...base,
          entityId: paramId ?? idOf(body),
          // A write: the version it created; a read: the one it was authorized by.
          policyVersion: requestContext.policyVersion() ?? this.store.loadedVersion(),
          result: 'ok',
        });
      }),
      catchError((error: unknown) => {
        // A non-HTTP error is mapped by HttpExceptionFilter (500 or 503 for a DB outage): logged as `error`.
        const status = error instanceof HttpException ? error.getStatus() : 'error';
        const fields = {
          message: `RBAC admin ${base.operation}: rejected ${status}`,
          ...base,
          entityId: paramId,
          policyVersion: this.store.loadedVersion(),
          result: status,
        };
        if (typeof status === 'number' && status < 500) {
          this.logger.warn(fields);
        } else {
          this.logger.error(fields);
        }
        return throwError(() => error);
      }),
    );
  }
}

/** The id of a created entity; never the body itself. */
function idOf(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { id, userId } = body as { id?: unknown; userId?: unknown };
  return typeof id === 'string' ? id : typeof userId === 'string' ? userId : undefined;
}
