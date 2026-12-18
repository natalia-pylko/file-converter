import { Injectable } from '@nestjs/common';

import { UserPermissionCheck } from '../common/user-permission.check';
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
    private readonly permissions: UserPermissionCheck,
    private readonly limiter: UserReadLimiter,
    private readonly audit: UsersAudit,
  ) {}

  async assert(
    actorUserId: string,
    targetUserId: string,
    operation: string,
  ): Promise<UserReadKind> {
    const kind: UserReadKind = actorUserId === targetUserId ? 'own' : 'foreign';
    if (kind === 'foreign') {
      await this.permissions.require(actorUserId, operation, 'read_any');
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
}
