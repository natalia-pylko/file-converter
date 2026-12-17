import { Injectable } from '@nestjs/common';

import {
  AuthorizationDecision,
  AuthorizationPolicy,
  PolicyUnavailableError,
} from './authorization-policy';

// Until RBAC (feature 05) exists, every protected route is 503: fail closed, never "allow all".
@Injectable()
export class NotConfiguredAuthorizationPolicy extends AuthorizationPolicy {
  authorize(): Promise<AuthorizationDecision> {
    return Promise.reject(new PolicyUnavailableError('rbac_snapshot'));
  }
}
