import { Injectable } from '@nestjs/common';

import { AuthorizationAudit } from '@/modules/authorization/authorization-audit';
import { PermissionDeniedException } from '@/modules/authorization/authorization.exceptions';
import { PermissionCheck } from '@/modules/authorization/permission-check';
import type { UsersAction } from '@/modules/rbac/rbac.types';

/** An extra `users@<action>` the guard cannot check: it depends on the target or the body. */
@Injectable()
export class UserPermissionCheck {
  constructor(
    private readonly permissions: PermissionCheck,
    private readonly audit: AuthorizationAudit,
  ) {}

  /** Denied → 403 and a log line; a policy outage → 503 (from `PermissionCheck`). */
  async require(actorUserId: string, operation: string, action: UsersAction): Promise<void> {
    const { allowed, policyVersion } = await this.permissions.decide(
      actorUserId,
      operation,
      'users',
      action,
    );
    if (!allowed) {
      this.audit.denied('permission_denied', {
        actorUserId,
        operation,
        permission: 'users',
        action,
        policyVersion,
      });
      throw new PermissionDeniedException();
    }
  }
}
