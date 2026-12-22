import { Injectable, Logger } from '@nestjs/common';

/** Versions and a reason only: never the snapshot contents (roles, users, grants). */
@Injectable()
export class RbacAudit {
  private readonly logger = new Logger('Rbac');

  snapshotReloaded(fromVersion: number | null, toVersion: number): void {
    this.logger.log({
      message: `RBAC snapshot reloaded: ${fromVersion ?? 'none'} → ${toVersion}`,
      event: 'rbac_snapshot_reloaded',
      fromVersion,
      toVersion,
    });
  }

  snapshotReloadFailed(fromVersion: number | null, reason: string, error: Error): void {
    this.logger.error(
      {
        message: `RBAC snapshot reload failed: ${reason}`,
        event: 'rbac_snapshot_reload_failed',
        fromVersion,
        reason,
        errorName: error.name,
      },
      error.stack,
    );
  }

  bootstrapSeeded(usersAssigned: number): void {
    this.logger.log({
      message: 'RBAC bootstrap: default roles and permissions created',
      event: 'rbac_bootstrap_seeded',
      usersAssigned,
    });
  }

  bootstrapAdminAssigned(userId: string): void {
    this.logger.log({
      message: 'RBAC bootstrap: admin role assigned',
      event: 'rbac_bootstrap_admin_assigned',
      userId,
    });
  }

  /** Nobody active holds rbac@manage and the env user cannot get it; the app still starts. */
  bootstrapAdminSkipped(
    reason: 'not_configured' | 'user_not_found' | 'user_not_active' | 'admin_role_lacks_manage',
    userId?: string,
  ): void {
    this.logger.warn({
      message: `RBAC bootstrap: no active rbac@manage holder, admin not assigned (${reason})`,
      event: 'rbac_bootstrap_admin_skipped',
      reason,
      ...(userId === undefined ? {} : { userId }),
    });
  }

  /** Course 1.5: every version change, with what caused it (the reload log shows only the reader's side). */
  versionChanged(
    version: number,
    cause: 'bootstrap' | 'default_role' | 'admin' | 'user_deletion',
    userId?: string,
  ): void {
    this.logger.log({
      message: `RBAC policy version changed to ${version} (${cause})`,
      event: 'rbac_policy_version_changed',
      version,
      cause,
      ...(userId === undefined ? {} : { userId }),
    });
  }

  /** Activation without the `user` role (deleted or not seeded): an admin must assign roles by hand. */
  defaultRoleMissing(userId: string): void {
    this.logger.warn({
      message: `RBAC: role "user" not found, activated user left without roles (assign by hand): userId=${userId}`,
      event: 'rbac_default_role_missing',
      userId,
    });
  }

  modulePermissionSeeded(permission: string): void {
    this.logger.log({
      message: `RBAC bootstrap: permission "${permission}" created`,
      event: 'rbac_module_permission_seeded',
      permission,
    });
  }

  /** Without the `user` role nobody could get the default grant: the next startup tries again. */
  modulePermissionSkipped(permission: string): void {
    this.logger.warn({
      message: `RBAC bootstrap: role "user" not found, defaults of "${permission}" skipped`,
      event: 'rbac_module_permission_skipped',
      permission,
      reason: 'default_role_missing',
    });
  }

  bootstrapFailed(error: Error): void {
    this.logger.error(
      {
        message: 'RBAC bootstrap failed',
        event: 'rbac_bootstrap_failed',
        errorName: error.name,
      },
      error.stack,
    );
  }
}
