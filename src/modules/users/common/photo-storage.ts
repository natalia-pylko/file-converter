import type { PhotoReadResult } from './photo-storage.types';

/** Port to the photo storage: the app knows only opaque keys, never paths or bucket names. */
export abstract class PhotoStorage {
  abstract read(key: string): Promise<PhotoReadResult>;
}
