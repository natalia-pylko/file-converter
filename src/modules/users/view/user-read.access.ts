import { Injectable } from '@nestjs/common';

import { AuthorizationAudit } from '@/modules/authorization/authorization-audit';
import { PermissionDeniedException } from '@/modules/authorization/authorization.exceptions';
import { PermissionCheck } from '@/modules/authorization/permission-check';

import { UserReadKind, UserReadLimiter } from './user-read.limiter';
import { UserReadRateLimitedException } from './user-view.exceptions';
import { UsersAudit } from './users-audit';

/**
 * Course 2.1.4 order after the guard's `users@read`: own or foreign → `users@read_any` for a foreign
 * target → read limit. The target is looked up only afterwards, so a missing id is 403 without the right.
 */
@Injectable()
export class UserReadAccess {
  constructor(
    private readonly permissions: PermissionCheck,
    private readonly limiter: UserReadLimiter,
    private readonly authorizationAudit: AuthorizationAudit,
    private readonly audit: UsersAudit,
  ) {}

  async assert(
    actorUserId: string,
    targetUserId: string,
    operation: string,
  ): Promise<UserReadKind> {
    const kind: UserReadKind = actorUserId === targetUserId ? 'own' : 'foreign';
    if (kind === 'foreign') {
      await this.requireReadAny(actorUserId, operation);
    }
    try {
      await this.limiter.hit(actorUserId, kind);
    } catch (error) {
      if (error instanceof UserReadRateLimitedException) {
        this.audit.rateLimited({ actorUserId, operation, kind });
      }
      throw error;
    }
    return kind;
  }

  private async requireReadAny(actorUserId: string, operation: string): Promise<void> {
    const { allowed, policyVersion } = await this.permissions.decide(
      actorUserId,
      operation,
      'users',
      'read_any',
    );
    if (!allowed) {
      this.authorizationAudit.denied('permission_denied', {
        actorUserId,
        operation,
        permission: 'users',
        action: 'read_any',
        policyVersion,
      });
      throw new PermissionDeniedException();
    }
  }
}
