/** The storage failed. Carries only an error code: an OS message holds a path. */
export class ResultStorageUnavailableError extends Error {
  constructor(readonly errorCode: string) {
    super('Result storage unavailable');
    this.name = 'ResultStorageUnavailableError';
  }
}
