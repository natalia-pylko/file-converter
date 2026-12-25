import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { errorCodeOf } from '@/core/logging/error-code';

import { createStorageMarker, requireStorageMarker } from './storage-marker';
import { StorageMarkerError } from './storage-marker.error';

const MARKER = '.test-storage';

describe('storage marker', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'marker-'));
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  it('an empty folder is a volume that is not mounted', async () => {
    const failure = await requireStorageMarker(root, MARKER).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(StorageMarkerError);
    expect(errorCodeOf(failure)).toBe('not_mounted');
  });

  it('the marker of another storage does not count', async () => {
    await writeFile(join(root, '.other-storage'), '');

    await expect(requireStorageMarker(root, MARKER)).rejects.toMatchObject({ code: 'not_mounted' });
  });

  it('create makes the folder and the marker, a repeat is fine', async () => {
    const dir = join(root, 'new', 'storage');

    await createStorageMarker(dir, MARKER);
    await createStorageMarker(dir, MARKER);

    await expect(requireStorageMarker(dir, MARKER)).resolves.toBeUndefined();
    await expect(readdir(dir)).resolves.toEqual([MARKER]);
  });
});
