import { Injectable } from '@nestjs/common';

import { RetryAfterException } from '@/core/http/errors/retry-after.exception';

import type { TargetAccessRequest } from './target-access.types';
import { resolveTargetKind, TargetKind } from './target-kind';
import { UserPermissionCheck } from './user-permission.check';

/** Own or foreign → `users@*_any` if needed → limit; the target is looked up only by the caller, afterwards. */
@Injectable()
export class TargetAccessCheck {
  constructor(private readonly permissions: UserPermissionCheck) {}

  /** Each call also spends one try of the user's limit. */
  async checkAccess(request: TargetAccessRequest): Promise<TargetKind> {
    const { actorUserId, targetUserId, operation, anyAction, requireAny } = request;
    const kind = resolveTargetKind(actorUserId, targetUserId);
    if (kind === 'foreign' || requireAny) {
      await this.permissions.require(actorUserId, operation, anyAction);
    }
    try {
      await request.hitLimit(kind);
    } catch (error) {
      if (error instanceof RetryAfterException) {
        request.onRateLimited(kind);
      }
      throw error;
    }
    return kind;
  }
}
