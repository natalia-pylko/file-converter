import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { errorCodeOrName } from '@/core/logging/error-code';

import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import { STORAGE_MARKER } from './result-storage.constants';

/** For development and tests; in production the marker is created by hand on the real volume. */
export async function createStorageMarker(root: string): Promise<void> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  await writeFile(join(root, STORAGE_MARKER), '', { flag: 'a' });
}

/** Throws without the marker: an empty mount point looks like a storage without files. */
export async function requireStorageMarker(root: string): Promise<void> {
  try {
    await stat(join(root, STORAGE_MARKER));
  } catch (error) {
    const code = errorCodeOrName(error);
    throw new ResultStorageUnavailableError(code === 'ENOENT' ? 'not_mounted' : code);
  }
}
