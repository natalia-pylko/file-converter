import type { Readable } from 'node:stream';

/** `unavailable` is a failure of the storage, `not_found` is a missing object: callers treat them differently. */
export type PhotoReadResult =
  | { status: 'found'; stream: Readable }
  | { status: 'not_found' }
  | { status: 'unavailable' };

export type PhotoDeleteResult = 'deleted' | 'not_found';

/** The storage failed. Carries only an error code: a message could hold a key or a path. */
export class PhotoStorageUnavailableError extends Error {
  constructor(readonly errorCode: string) {
    super('Photo storage unavailable');
    this.name = 'PhotoStorageUnavailableError';
  }
}
