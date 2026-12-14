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
}
