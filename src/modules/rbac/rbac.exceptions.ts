/** The loaded rows break a link rule: the snapshot is not built. Internal, never an HTTP body. */
export class SnapshotIntegrityError extends Error {
  constructor(readonly reason: string) {
    super(`RBAC snapshot integrity: ${reason}`);
    this.name = 'SnapshotIntegrityError';
  }
}
