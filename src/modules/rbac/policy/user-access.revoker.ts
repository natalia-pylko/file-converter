import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Propagation, runOnTransactionCommit, Transactional } from 'typeorm-transactional';

import { requestContext } from '@/core/logging/request-context';

import { LastRbacManagerException } from '../admin/common/rbac-admin.exceptions';
import { UserRole } from '../entities/user-role.entity';
import { RbacAudit } from '../rbac-audit';
import { RbacPolicyRepository } from './rbac-policy.repository';

/** For user deletion: takes every role away under the policy lock, in the caller's transaction. */
@Injectable()
export class UserAccessRevoker {
  constructor(
    private readonly repository: RbacPolicyRepository,
    @InjectRepository(UserRole) private readonly userRoles: Repository<UserRole>,
    private readonly audit: RbacAudit,
  ) {}

  @Transactional({ propagation: Propagation.MANDATORY })
  async lockPolicy(): Promise<void> {
    await this.repository.lockState();
  }

  /** For anonymization: roles that outlived the acceptance. No manager check: the user is not active. */
  @Transactional({ propagation: Propagation.MANDATORY })
  async removeLeftovers(userId: string): Promise<void> {
    const { affected } = await this.userRoles.delete({ userId });
    if (affected) {
      await this.publishNewVersion();
    }
  }

  /** Call while the user is still `active`: the "was there a manager" check counts them only then. */
  @Transactional({ propagation: Propagation.MANDATORY })
  async revokeAllRoles(userId: string): Promise<void> {
    const hadManager = await this.repository.hasActiveRbacManager();
    await this.userRoles.delete({ userId });
    if (hadManager && !(await this.repository.hasActiveRbacManager())) {
      throw new LastRbacManagerException();
    }
    await this.publishNewVersion();
  }

  private async publishNewVersion(): Promise<void> {
    const version = await this.repository.bumpVersion();
    runOnTransactionCommit(() => {
      requestContext.setPolicyVersion(version);
      this.audit.versionChanged(version, 'user_deletion');
    });
  }
}
