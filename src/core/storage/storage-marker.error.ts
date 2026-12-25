/** The folder is not the expected volume. Carries only a code: an OS message holds a path. */
export class StorageMarkerError extends Error {
  constructor(readonly code: string) {
    super('Storage marker check failed');
    this.name = 'StorageMarkerError';
  }
}
