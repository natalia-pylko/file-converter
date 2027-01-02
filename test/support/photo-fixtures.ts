import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PHOTO_STORAGE_MARKER } from '@/modules/users/common/photo-storage.constants';

/** A temporary photo folder for e2e: the app reads it through `LocalPhotoStorage`. */
export interface PhotoDir {
  dir: string;
  /** Puts a file with these bytes under the storage key. */
  write(key: string, bytes: Buffer): Promise<void>;
  cleanup(): Promise<void>;
}

/** Not a real image: the read route never decodes, it only streams the stored bytes. */
export const WEBP_BYTES = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 fake-photo-bytes', 'latin1');

export async function createPhotoDir(): Promise<PhotoDir> {
  const root = await mkdtemp(join(tmpdir(), 'e2e-photos-'));
  const dir = join(root, 'photos');
  await mkdir(dir);
  await writeFile(join(dir, PHOTO_STORAGE_MARKER), '');
  return {
    dir,
    write: (key, bytes) => writeFile(join(dir, key), bytes),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}
