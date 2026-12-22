import { Injectable } from '@nestjs/common';

import { UserPermissionCheck } from '../common/user-permission.check';
import { UserUpdateRateLimitedException } from './user-update.exceptions';
import { UserUpdateAudit } from './user-update.audit';
import { UserUpdateLimiter } from './user-update.limiter';
import { UpdatedField, UserUpdateKind } from './user-update.types';

/** Fields only an admin may send, even for their own profile. */
const ADMIN_FIELDS: readonly UpdatedField[] = ['email', 'status'];

/**
 * Course 3.1.5 order after the guard's `users@update`: someone else's id, or `email`/`status` in
 * the body → `users@update_any` → change limit. The target is looked up only afterwards.
 */
@Injectable()
export class UserUpdateAccess {
  constructor(
    private readonly permissions: UserPermissionCheck,
    private readonly limiter: UserUpdateLimiter,
    private readonly audit: UserUpdateAudit,
  ) {}

  async assert(
    actorUserId: string,
    targetUserId: string,
    fields: readonly UpdatedField[],
    operation: string,
  ): Promise<UserUpdateKind> {
    const kind: UserUpdateKind = actorUserId === targetUserId ? 'own' : 'foreign';
    if (kind === 'foreign' || fields.some((field) => ADMIN_FIELDS.includes(field))) {
      await this.permissions.require(actorUserId, operation, 'update_any');
    }
    try {
      await this.limiter.hit(actorUserId);
    } catch (error) {
      if (error instanceof UserUpdateRateLimitedException) {
        this.audit.rateLimited({ actorUserId, operation, kind });
      }
      throw error;
    }
    return kind;
  }
}
