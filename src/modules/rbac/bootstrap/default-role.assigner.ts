import { Injectable } from '@nestjs/common';
import { Propagation, Transactional } from 'typeorm-transactional';

import { RbacAudit } from '../rbac-audit';
import { RbacPolicyRepository } from '../policy/rbac-policy.repository';
import { ROLE_USER } from '../rbac.constants';

/** Course: a user becomes `active` and gets `user` in the same transaction; `pending` gets nothing. */
@Injectable()
export class DefaultRoleAssigner {
  constructor(
    private readonly repository: RbacPolicyRepository,
    private readonly audit: RbacAudit,
  ) {}

  /**
   * Call before locking the user row: blocking a user (PATCH) takes the policy, then the user, so
   * activation must not hold the user while it waits for the policy (deadlock).
   */
  @Transactional({ propagation: Propagation.MANDATORY })
  async lockPolicy(): Promise<void> {
    await this.repository.lockState();
  }

  /** MANDATORY: the role must commit or roll back together with the status change. */
  @Transactional({ propagation: Propagation.MANDATORY })
  async assign(userId: string): Promise<void> {
    // RBAC writers lock the version row before RBAC rows (05b relies on it); already held when `lockPolicy` ran.
    await this.repository.lockState();
    if (await this.repository.assignRole(userId, ROLE_USER)) {
      this.audit.versionChanged(await this.repository.bumpVersion(), 'default_role', userId);
      return;
    }
    // Not inserted: either the user already has it, or the role is missing (not seeded yet).
    if (!(await this.repository.hasRole(userId, ROLE_USER))) {
      this.audit.defaultRoleMissing(userId);
    }
  }
}
