import { Injectable } from '@nestjs/common';

import {
  AuthorizationDecision,
  AuthorizationPolicy,
} from '@/modules/authorization/authorization-policy';

import { isAllowed } from './is-allowed';
import { RbacSnapshotStore } from './rbac-snapshot.store';

/** Roles come from the current snapshot, never from the JWT. */
@Injectable()
export class RbacAuthorizationPolicy extends AuthorizationPolicy {
  constructor(private readonly store: RbacSnapshotStore) {
    super();
  }

  async authorize(
    userId: string,
    permission: string,
    action: string,
  ): Promise<AuthorizationDecision> {
    const snapshot = await this.store.current();
    return {
      allowed: isAllowed(snapshot, userId, permission, action),
      policyVersion: snapshot.version,
    };
  }
}
