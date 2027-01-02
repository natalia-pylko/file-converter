import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { STORAGE_MARKER } from './result-storage.constants';
import { createStorageMarker, requireStorageMarker } from './storage-marker';

describe('storage marker', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'marker-'));
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  it('an empty folder is a volume that is not mounted', async () => {
    await expect(requireStorageMarker(root)).rejects.toMatchObject({ errorCode: 'not_mounted' });
  });

  it('create makes the folder and the marker, a repeat is fine', async () => {
    const dir = join(root, 'new', 'storage');

    await createStorageMarker(dir);
    await createStorageMarker(dir);

    await expect(requireStorageMarker(dir)).resolves.toBeUndefined();
    await expect(readdir(dir)).resolves.toEqual([STORAGE_MARKER]);
  });
});
