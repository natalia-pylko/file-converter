import type { PhotoDeleteResult, PhotoReadResult } from './photo-storage.types';

/** Port to the photo storage: the app knows only opaque keys, never paths or bucket names. */
export abstract class PhotoStorage {
  abstract read(key: string): Promise<PhotoReadResult>;

  /** Stores a new object; an existing key is an error. Failure → `PhotoStorageUnavailableError`. */
  abstract write(key: string, bytes: Buffer): Promise<void>;

  /** `not_found` is a success for callers that retry. Failure → `PhotoStorageUnavailableError`. */
  abstract delete(key: string): Promise<PhotoDeleteResult>;

  /**
   * Keys of objects last written before `before`, in non-empty pages of at most `ORPHAN_PAGE_SIZE`:
   * input of the orphan scan.
   */
  abstract listOlderThan(before: Date): AsyncIterable<string[]>;
}
