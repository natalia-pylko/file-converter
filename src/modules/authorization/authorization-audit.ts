import { Injectable, Logger } from '@nestjs/common';

import type { PolicyDependency } from '../../core/access/authorization-policy';

export interface DecisionLogFields {
  actorUserId: string;
  operation: string;
  permission?: string;
  action?: string;
  policyVersion?: number;
}

export type DenyCategory = 'permission_denied' | 'ownership_denied';
// `policy`: the policy threw something other than PolicyUnavailableError (a bug), still 503.
export type UnavailableDependency = 'users' | 'route_configuration' | 'policy' | PolicyDependency;

/** Ids and names only: never tokens, cookies, headers or the user's roles. `requestId` comes from AppLogger. */
@Injectable()
export class AuthorizationAudit {
  private readonly logger = new Logger('Authorization');

  denied(category: DenyCategory, fields: DecisionLogFields): void {
    this.logger.warn({
      message: `Access denied: ${category} on ${fields.operation}`,
      event: 'authorization_denied',
      result: 'denied',
      category,
      ...fields,
    });
  }

  granted(fields: DecisionLogFields, critical: boolean): void {
    const event = {
      message: `Access granted: ${fields.operation}`,
      event: 'authorization_granted',
      result: 'granted',
      ...fields,
    };
    if (critical) {
      this.logger.log(event);
    } else {
      this.logger.debug(event);
    }
  }

  /** `bug`: an unexpected error behind a 503; its name and stack are logged, the filter won't. */
  unavailable(
    dependency: UnavailableDependency,
    operation: string,
    actorUserId?: string,
    bug?: Error,
  ): void {
    const event = {
      message: `Access check unavailable: ${dependency} on ${operation}`,
      event: 'authorization_unavailable',
      dependency,
      operation,
      ...(actorUserId && { actorUserId }),
      ...(bug && { errorName: bug.name }),
    };
    if (bug) {
      this.logger.error(event, bug.stack);
    } else {
      this.logger.error(event);
    }
  }
}
