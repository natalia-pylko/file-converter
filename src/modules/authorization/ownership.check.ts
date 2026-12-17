import { Injectable } from '@nestjs/common';

import { AuthorizationAudit } from './authorization-audit';
import { OwnershipDeniedException } from './authorization.exceptions';

/** Called by a handler after it loaded the resource (404 first), so a missing id is not a 403. */
@Injectable()
export class OwnershipCheck {
  constructor(private readonly audit: AuthorizationAudit) {}

  assert(ownerId: string, actorUserId: string, operation: string): void {
    if (ownerId === actorUserId) {
      return;
    }
    this.audit.denied('ownership_denied', { actorUserId, operation });
    throw new OwnershipDeniedException();
  }
}
