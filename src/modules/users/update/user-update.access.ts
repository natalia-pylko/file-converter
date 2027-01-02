import { Injectable } from '@nestjs/common';

import { TargetAccessCheck } from '../common/target-access.check';
import type { TargetKind } from '../common/target-kind';
import { UserUpdateAudit } from './user-update.audit';
import { UserUpdateLimiter } from './user-update.limiter';
import { UpdatedField } from './user-update.types';

/** Fields only an admin may send, even for their own profile. */
const ADMIN_FIELDS: readonly UpdatedField[] = ['email', 'status'];

/**
 * Course 3.1.5 order after the guard's `users@update`: someone else's id, or `email`/`status` in
 * the body → `users@update_any` → change limit. The target is looked up only afterwards.
 */
@Injectable()
export class UserUpdateAccess {
  constructor(
    private readonly access: TargetAccessCheck,
    private readonly limiter: UserUpdateLimiter,
    private readonly audit: UserUpdateAudit,
  ) {}

  /** Each call also spends one try of the user's limit. */
  checkAccess(
    actorUserId: string,
    targetUserId: string,
    fields: readonly UpdatedField[],
    operation: string,
  ): Promise<TargetKind> {
    return this.access.checkAccess({
      actorUserId,
      targetUserId,
      operation,
      anyAction: 'update_any',
      requireAny: fields.some((field) => ADMIN_FIELDS.includes(field)),
      hitLimit: () => this.limiter.hit(actorUserId),
      onRateLimited: (kind) => this.audit.rateLimited({ actorUserId, operation, kind }),
    });
  }
}
