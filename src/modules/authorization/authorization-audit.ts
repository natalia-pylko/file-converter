import { Injectable, Logger } from '@nestjs/common';

import type { PolicyDependency } from './authorization-policy';

export interface DecisionLogFields {
  actorUserId: string;
  operation: string;
  permission?: string;
  action?: string;
  policyVersion?: number;
}

export type DenyCategory = 'permission_denied' | 'ownership_denied';
export type UnavailableDependency = 'users' | 'route_configuration' | PolicyDependency;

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

  unavailable(dependency: UnavailableDependency, operation: string, actorUserId?: string): void {
    this.logger.error({
      message: `Access check unavailable: ${dependency} on ${operation}`,
      event: 'authorization_unavailable',
      dependency,
      operation,
      ...(actorUserId && { actorUserId }),
    });
  }
}
