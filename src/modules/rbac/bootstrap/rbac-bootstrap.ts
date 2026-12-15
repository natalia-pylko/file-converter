import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { UserStatus } from '@/modules/users/user-status.enum';

import { RbacAudit } from '../rbac-audit';
import { RbacPolicyRepository } from '../policy/rbac-policy.repository';
import { RbacSettings } from '../rbac-settings';
import { RbacSnapshotStore } from '../policy/rbac-snapshot.store';
import { ROLE_ADMIN, ROLE_USER } from '../rbac.constants';

/** Course bootstrap + the first-admin safety net, then the first snapshot load. Never crashes startup. */
@Injectable()
export class RbacBootstrap implements OnApplicationBootstrap {
  constructor(
    private readonly repository: RbacPolicyRepository,
    private readonly store: RbacSnapshotStore,
    private readonly settings: RbacSettings,
    private readonly audit: RbacAudit,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.seedInTransaction();
    } catch (cause) {
      this.audit.bootstrapFailed(cause instanceof Error ? cause : new Error(String(cause)));
    }
    try {
      await this.store.reload();
    } catch {
      // The store logged it; readiness stays down and the next request tries again.
    }
  }

  /** FOR UPDATE on the version row first: a second instance waits and then sees the seeded config. */
  @Transactional()
  async seedInTransaction(): Promise<void> {
    await this.repository.lockState();
    const seeded = await this.repository.isConfigEmpty();
    if (seeded) {
      await this.repository.seedDefaults();
    }
    let changed = seeded;
    if (!(await this.repository.hasActiveRbacManager())) {
      changed = (await this.assignBootstrapAdmin()) || changed;
    }
    // After the admin: the env user already has a role and does not also get `user`.
    if (seeded) {
      this.audit.bootstrapSeeded(
        await this.repository.assignRoleToActiveUsersWithoutRoles(ROLE_USER),
      );
    }
    if (changed) {
      this.audit.versionChanged(await this.repository.bumpVersion(), 'bootstrap');
    }
  }

  private async assignBootstrapAdmin(): Promise<boolean> {
    const userId = this.settings.bootstrapAdminUserId;
    if (!userId) {
      this.audit.bootstrapAdminSkipped('not_configured');
      return false;
    }
    const status = await this.repository.findUserStatus(userId);
    if (status === null) {
      this.audit.bootstrapAdminSkipped('user_not_found', userId);
      return false;
    }
    if (status !== UserStatus.Active) {
      this.audit.bootstrapAdminSkipped('user_not_active', userId);
      return false;
    }
    const assigned = await this.repository.assignRole(userId, ROLE_ADMIN);
    // The `admin` role may be missing or stripped of rbac@manage (05b edits): still no manager.
    if (!(await this.repository.hasActiveRbacManager())) {
      this.audit.bootstrapAdminSkipped('admin_role_lacks_manage', userId);
      return assigned;
    }
    if (assigned) {
      this.audit.bootstrapAdminAssigned(userId);
    }
    return assigned;
  }
}
