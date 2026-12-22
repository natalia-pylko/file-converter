import { Injectable } from '@nestjs/common';

import { DefaultRoleReadiness } from '@/core/health/checks/default-role-readiness';

import { RbacPolicyRepository } from '../policy/rbac-policy.repository';
import { ROLE_USER } from '../rbac.constants';

@Injectable()
export class DefaultRoleCheck extends DefaultRoleReadiness {
  constructor(private readonly repository: RbacPolicyRepository) {
    super();
  }

  async checkReady(): Promise<boolean> {
    try {
      return await this.repository.roleExists(ROLE_USER);
    } catch {
      return false; // a DB outage: a probe answers 503, never 500
    }
  }
}
