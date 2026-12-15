import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { requestContext } from '@/core/logging/request-context';

import { RbacAudit } from '../../rbac-audit';
import { RbacPolicyRepository } from '../../policy/rbac-policy.repository';
import { LastRbacManagerException } from './rbac-admin.exceptions';

/** Every admin write: one transaction with the version, serialized, never leaving RBAC unmanaged. */
@Injectable()
export class PolicyChangeRunner {
  constructor(
    private readonly repository: RbacPolicyRepository,
    private readonly audit: RbacAudit,
  ) {}

  @Transactional()
  async run<T>(change: () => Promise<T>): Promise<T> {
    // Version row first (like bootstrap and activation): admins wait for each other here.
    await this.repository.lockState();
    const result = await change();
    // Inside the transaction: the check sees this change, a throw rolls it back.
    if (!(await this.repository.hasActiveRbacManager())) {
      throw new LastRbacManagerException();
    }
    const version = await this.repository.bumpVersion();
    requestContext.setPolicyVersion(version);
    this.audit.versionChanged(version, 'admin');
    return result;
  }
}
