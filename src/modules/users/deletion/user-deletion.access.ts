import { HttpException, Injectable } from '@nestjs/common';

import { resolveTargetKind } from '../common/target-kind';
import { UserPermissionCheck } from '../common/user-permission.check';

/** Deletion routes work on someone else only: own id is refused, a foreign one needs `users@delete_any`. */
@Injectable()
export class UserDeletionAccess {
  constructor(private readonly permissions: UserPermissionCheck) {}

  async assertForeign(
    actorUserId: string,
    targetUserId: string,
    operation: string,
    ownError: HttpException,
  ): Promise<void> {
    if (resolveTargetKind(actorUserId, targetUserId) === 'own') {
      throw ownError;
    }
    await this.permissions.require(actorUserId, operation, 'delete_any');
  }
}
