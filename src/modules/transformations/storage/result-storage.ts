import type { Readable } from 'node:stream';

import type { StoredFileDelete, StoredFileRead } from './result-storage.types';

/** Port to the result storage; every failure is a `ResultStorageUnavailableError`. */
export abstract class ResultStorage {
  /** Writes the object once; an existing key is success (a repeat after a lost DB update). */
  abstract save(key: string, content: Readable, size: number): Promise<void>;

  abstract read(key: string): Promise<StoredFileRead>;

  abstract delete(key: string): Promise<StoredFileDelete>;
}
