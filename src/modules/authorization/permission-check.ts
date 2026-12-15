import { Injectable } from '@nestjs/common';

import {
  AuthorizationDecision,
  AuthorizationPolicy,
  PolicyUnavailableError,
} from '@/core/access/authorization-policy';

import { AuthorizationAudit } from './authorization-audit';
import { AuthorizationUnavailableException } from './authorization.exceptions';

/** The one place that asks the policy: the guard and handlers that decide a second permission use it. */
@Injectable()
export class PermissionCheck {
  constructor(
    private readonly policy: AuthorizationPolicy,
    private readonly audit: AuthorizationAudit,
  ) {}

  /** Course 1.3.6: whatever the policy failure, the answer is 503 with a category, never allow. */
  async decide(
    actorUserId: string,
    operation: string,
    permission: string,
    action: string,
  ): Promise<AuthorizationDecision> {
    try {
      return await this.policy.authorize(actorUserId, permission, action);
    } catch (error) {
      if (error instanceof PolicyUnavailableError) {
        this.audit.unavailable(error.dependency, operation, actorUserId);
      } else {
        const bug = error instanceof Error ? error : new Error(String(error));
        this.audit.unavailable('policy', operation, actorUserId, bug);
      }
      throw new AuthorizationUnavailableException({ cause: error });
    }
  }
}
