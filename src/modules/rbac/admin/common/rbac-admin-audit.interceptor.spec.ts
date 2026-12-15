import { CallHandler, ConflictException, ExecutionContext, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';

import { requestContext } from '@/core/logging/request-context';

import { RbacSnapshotStore } from '../../policy/rbac-snapshot.store';
import { RbacAdminAuditInterceptor } from './rbac-admin-audit.interceptor';
import { RBAC_ENTITY } from './rbac-admin.constants';

class RolesController {
  create(this: void): void {}
}

const contextFor = (params: Record<string, string>): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ userId: 'actor-1', params }) }),
    getClass: () => RolesController,
    getHandler: () => RolesController.prototype.create,
  }) as unknown as ExecutionContext;

describe('RbacAdminAuditInterceptor', () => {
  const reflector = new Reflector();
  const store = { loadedVersion: () => 8 } as unknown as RbacSnapshotStore;
  const interceptor = new RbacAdminAuditInterceptor(reflector, store);
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    Reflect.defineMetadata(RBAC_ENTITY, 'role', RolesController);
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('ok: actor, operation, entity, the created id and the policy version; never the body', async () => {
    const handler: CallHandler = {
      handle: () => {
        requestContext.setPolicyVersion(9);
        return of({ id: 'role-1', description: 'private' });
      },
    };

    await requestContext.run({ requestId: 'r1' }, () =>
      lastValueFrom(interceptor.intercept(contextFor({}), handler)),
    );

    expect(log).toHaveBeenCalledWith({
      message: 'RBAC admin RolesController.create: ok',
      event: 'rbac_admin_operation',
      actorUserId: 'actor-1',
      operation: 'RolesController.create',
      entityType: 'role',
      entityId: 'role-1',
      policyVersion: 9,
      result: 'ok',
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('a 4xx is a warn with the status and the path id; the error is rethrown', async () => {
    const failure = new ConflictException();
    const handler: CallHandler = { handle: () => throwError(() => failure) };

    const roleId = '0b6f3a52-6a0e-4a43-9d36-2a3c8f1d7e11';

    await expect(
      lastValueFrom(interceptor.intercept(contextFor({ roleId }), handler)),
    ).rejects.toBe(failure);

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: roleId, policyVersion: 8, result: 409 }),
    );
  });

  it('a malformed path id is not logged', async () => {
    const handler: CallHandler = { handle: () => throwError(() => new ConflictException()) };

    await expect(
      lastValueFrom(interceptor.intercept(contextFor({ roleId: 'x"} injected' }), handler)),
    ).rejects.toThrow();

    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ entityId: undefined }));
  });

  it('a non-HTTP error is an error log with result `error` (the filter decides 500 or 503)', async () => {
    const handler: CallHandler = { handle: () => throwError(() => new Error('db')) };

    await expect(lastValueFrom(interceptor.intercept(contextFor({}), handler))).rejects.toThrow();

    expect(error).toHaveBeenCalledWith(expect.objectContaining({ result: 'error' }));
  });
});
