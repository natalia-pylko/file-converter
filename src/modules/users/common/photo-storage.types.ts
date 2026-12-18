import type { Readable } from 'node:stream';

/** `unavailable` is a failure of the storage, `not_found` is a missing object: callers treat them differently. */
export type PhotoReadResult =
  | { status: 'found'; stream: Readable }
  | { status: 'not_found' }
  | { status: 'unavailable' };
