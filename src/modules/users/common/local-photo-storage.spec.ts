import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import { LocalPhotoStorage } from './local-photo-storage';
import type { UsersSettings } from './users-settings';

const readAll = async (stream: Readable): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
};

describe('LocalPhotoStorage', () => {
  let root: string;
  let dir: string;
  let storage: LocalPhotoStorage;

  const storageFor = (photoDir: string) =>
    new LocalPhotoStorage({ photoDir } as unknown as UsersSettings);

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'photos-'));
    dir = join(root, 'photos');
    await mkdir(dir);
    storage = storageFor(dir);
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  it('found: returns a stream with the file content', async () => {
    await writeFile(join(dir, 'abc123.webp'), 'webp-bytes');

    const result = await storage.read('abc123.webp');

    expect(result.status).toBe('found');
    if (result.status === 'found') {
      await expect(readAll(result.stream)).resolves.toBe('webp-bytes');
    }
  });

  it('not_found: no such file in an existing folder', async () => {
    await expect(storage.read('missing.webp')).resolves.toEqual({ status: 'not_found' });
  });

  it.each(['', '.', '..', '../secret', 'a/b', 'a\\b', 'x'.repeat(256), 'a b', 'ключ'])(
    'not_found without touching the disk for the key %j',
    async (key) => {
      await writeFile(join(root, 'secret'), 'must stay unreadable');
      await expect(storage.read(key)).resolves.toEqual({ status: 'not_found' });
    },
  );

  it('not_found: the key names a folder, not a file', async () => {
    await mkdir(join(dir, 'sub'));
    await expect(storage.read('sub')).resolves.toEqual({ status: 'not_found' });
  });

  it('unavailable: the photo folder does not exist', async () => {
    await expect(storageFor(join(root, 'nope')).read('a.webp')).resolves.toEqual({
      status: 'unavailable',
    });
  });

  it('unavailable: the photo folder is a file', async () => {
    await writeFile(join(root, 'afile'), 'x');
    await expect(storageFor(join(root, 'afile')).read('a.webp')).resolves.toEqual({
      status: 'unavailable',
    });
  });
});
