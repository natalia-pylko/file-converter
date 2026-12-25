import { Injectable } from '@nestjs/common';

import { TargetAccessCheck } from '../common/target-access.check';
import type { TargetKind } from '../common/target-kind';
import { UserReadLimiter } from './user-read.limiter';
import { UsersAudit } from './users-audit';

/**
 * Course 2.1.4 order after the guard's `users@read`: own or foreign → `users@read_any` for a foreign
 * target → read limit. The target is looked up only afterwards, so a missing id is 403 without the right.
 */
@Injectable()
export class UserReadAccess {
  constructor(
    private readonly access: TargetAccessCheck,
    private readonly limiter: UserReadLimiter,
    private readonly audit: UsersAudit,
  ) {}

  /** Each call also spends one try of the user's limit. */
  checkAccess(actorUserId: string, targetUserId: string, operation: string): Promise<TargetKind> {
    return this.access.checkAccess({
      actorUserId,
      targetUserId,
      operation,
      anyAction: 'read_any',
      hitLimit: (kind) => this.limiter.hit(actorUserId, kind),
      onRateLimited: (kind) => this.audit.rateLimited({ actorUserId, operation, kind }),
    });
  }
}
