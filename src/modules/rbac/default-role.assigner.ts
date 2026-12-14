import { Injectable } from '@nestjs/common';
import { Propagation, Transactional } from 'typeorm-transactional';

import { RbacAudit } from './rbac-audit';
import { RbacPolicyRepository } from './rbac-policy.repository';
import { ROLE_USER } from './rbac.constants';

/** Course: a user becomes `active` and gets `user` in the same transaction; `pending` gets nothing. */
@Injectable()
export class DefaultRoleAssigner {
  constructor(
    private readonly repository: RbacPolicyRepository,
    private readonly audit: RbacAudit,
  ) {}

  /** MANDATORY: the role must commit or roll back together with the status change. */
  @Transactional({ propagation: Propagation.MANDATORY })
  async assign(userId: string): Promise<void> {
    // Version row first, like the bootstrap: one lock order, no deadlock between them.
    await this.repository.lockState();
    if (await this.repository.assignRole(userId, ROLE_USER)) {
      await this.repository.bumpVersion();
      return;
    }
    // Not inserted: either the user already has it, or the role is missing (not seeded yet).
    if (!(await this.repository.hasRole(userId, ROLE_USER))) {
      this.audit.defaultRoleMissing(userId);
    }
  }
}
