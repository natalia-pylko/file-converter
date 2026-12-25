import { Injectable } from '@nestjs/common';

import { PolicyUnavailableError } from '@/core/access/authorization-policy';

import { buildPolicySnapshot } from './build-policy-snapshot';
import { RbacAudit } from '../rbac-audit';
import { RbacPolicyRepository } from './rbac-policy.repository';
import { SnapshotIntegrityError } from '../rbac.exceptions';
import type { PolicySnapshot } from '../rbac.types';

/** Course 1.3.6: compare the version before every check, reload fully, replace in one assignment. */
@Injectable()
export class RbacSnapshotStore {
  private snapshot?: PolicySnapshot;
  // After a failed load the old snapshot is never served, even if the version did not change.
  private lastLoadFailed = false;
  private loading?: Promise<PolicySnapshot>;

  constructor(
    private readonly repository: RbacPolicyRepository,
    private readonly audit: RbacAudit,
  ) {}

  async freshSnapshot(): Promise<PolicySnapshot> {
    let version: number;
    try {
      version = await this.repository.readVersion();
    } catch (cause) {
      throw new PolicyUnavailableError('rbac_version', { cause });
    }
    const snapshot = this.snapshot;
    if (snapshot && !this.lastLoadFailed && snapshot.version === version) {
      return snapshot;
    }
    const loaded = await this.reload();
    // A load started before this request saw `version` may be older: read once more.
    return loaded.version < version ? this.reload() : loaded;
  }

  /** Single-flight: parallel callers share one load. */
  reload(): Promise<PolicySnapshot> {
    this.loading ??= this.load().finally(() => {
      this.loading = undefined;
    });
    return this.loading;
  }

  /** The version this process decided by last (the guard checked it on this request); for audit only. */
  loadedVersion(): number | undefined {
    return this.snapshot?.version;
  }

  ready(): boolean {
    return this.snapshot !== undefined && !this.lastLoadFailed;
  }

  /** Readiness probe: the same version check as a request, so a failed startup load recovers without traffic. */
  async checkReady(): Promise<boolean> {
    try {
      await this.freshSnapshot();
      return true;
    } catch {
      return false; // logged by load(); a version read failure is the DB outage itself
    }
  }

  private async load(): Promise<PolicySnapshot> {
    const fromVersion = this.snapshot?.version ?? null;
    try {
      const { version, rows } = await this.repository.readSnapshotRows();
      const next = buildPolicySnapshot(rows, version);
      this.snapshot = next;
      this.lastLoadFailed = false;
      this.audit.snapshotReloaded(fromVersion, version);
      return next;
    } catch (cause) {
      this.lastLoadFailed = true;
      const error = cause instanceof Error ? cause : new Error(String(cause));
      const reason = cause instanceof SnapshotIntegrityError ? cause.reason : 'read_failed';
      this.audit.snapshotReloadFailed(fromVersion, reason, error);
      throw new PolicyUnavailableError('rbac_snapshot', { cause });
    }
  }
}
