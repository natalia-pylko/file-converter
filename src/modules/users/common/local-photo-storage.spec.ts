import * as fs from 'node:fs/promises';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import { Logger } from '@nestjs/common';

import { LocalPhotoStorage } from './local-photo-storage';
import { ORPHAN_PAGE_SIZE, PHOTO_STORAGE_MARKER } from './photo-storage.constants';
import { PhotoStorageUnavailableError } from './photo-storage.types';
import type { UsersSettings } from './users-settings';

// Built-in exports cannot be spied on: the real module, with `opendir` replaceable.
jest.mock('node:fs/promises', () => {
  const actual = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
  return { ...actual, opendir: jest.fn(actual.opendir) };
});

const readAll = async (stream: Readable): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
};

const collect = async (pages: AsyncIterable<string[]>): Promise<string[][]> => {
  const all: string[][] = [];
  for await (const page of pages) all.push(page);
  return all;
};

describe('LocalPhotoStorage', () => {
  let root: string;
  let dir: string;
  let storage: LocalPhotoStorage;

  const storageFor = (photoDir: string, nodeEnv: UsersSettings['nodeEnv'] = 'test') =>
    new LocalPhotoStorage({ photoDir, nodeEnv } as UsersSettings);

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'photos-'));
    dir = join(root, 'photos');
    await mkdir(dir);
    await writeFile(join(dir, PHOTO_STORAGE_MARKER), '');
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

  it.each(['development', 'test'] as const)(
    '%s: creates a missing photo folder on start, then works',
    async (nodeEnv) => {
      const fresh = storageFor(join(root, 'new', 'photos'), nodeEnv);

      await fresh.onModuleInit();
      await fresh.write('k1', Buffer.from('x'));

      await expect(readdir(join(root, 'new', 'photos'))).resolves.toEqual([
        PHOTO_STORAGE_MARKER,
        'k1',
      ]);
    },
  );

  describe('start in production', () => {
    let errors: unknown[][];

    beforeEach(() => {
      errors = [];
      jest.spyOn(Logger.prototype, 'error').mockImplementation((...args: unknown[]) => {
        errors.push(args);
      });
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('a missing folder is not created: delete is unavailable, the error has no path', async () => {
      const missing = storageFor(join(root, 'nope'), 'production');

      await missing.onModuleInit();

      await expect(readdir(root)).resolves.toEqual(['photos']);
      await expect(missing.delete('k1')).rejects.toBeInstanceOf(PhotoStorageUnavailableError);
      expect(errors).toEqual([
        [
          {
            message: 'Photo storage is not ready',
            event: 'users_photo_storage_missing',
            errorCode: 'not_mounted',
          },
        ],
      ]);
    });

    it('an existing folder works and logs no error', async () => {
      const existing = storageFor(dir, 'production');

      await existing.onModuleInit();
      await existing.write('k1', Buffer.from('x'));

      await expect(existing.delete('k1')).resolves.toBe('deleted');
      expect(errors).toEqual([]);
    });
  });

  describe('a folder without the marker (volume not mounted)', () => {
    let empty: string;

    beforeEach(async () => {
      empty = join(root, 'empty');
      await mkdir(empty);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    const notMounted = { errorCode: 'not_mounted' };

    it('in production it stays empty, and a missing file is not a success', async () => {
      const unmounted = storageFor(empty, 'production');

      await unmounted.onModuleInit();

      await expect(unmounted.delete('k1')).rejects.toMatchObject(notMounted);
      await expect(unmounted.read('k1')).resolves.toEqual({ status: 'unavailable' });
      await expect(readdir(empty)).resolves.toEqual([]);
    });

    it('writes nothing and lists nothing', async () => {
      const unmounted = storageFor(empty, 'production');

      await expect(unmounted.write('k1', Buffer.from('x'))).rejects.toMatchObject(notMounted);
      await expect(collect(unmounted.listOlderThan(new Date()))).rejects.toMatchObject(notMounted);
      await expect(readdir(empty)).resolves.toEqual([]);
    });

    it('the marker of the result storage does not count', async () => {
      await writeFile(join(empty, '.result-storage'), '');

      await expect(storageFor(empty, 'production').delete('k1')).rejects.toMatchObject(notMounted);
    });
  });

  it('start removes unfinished writes, keeps finished photos and the marker', async () => {
    const key = 'a'.repeat(32);
    // The last one only looks unfinished: not `<32 hex key>.tmp-<16 hex>`, so it is not ours to remove.
    const names = [key, `${key}.tmp-0123456789abcdef`, `${'b'.repeat(32)}.tmp-fedcba9876543210`];
    for (const name of [...names, 'notes.tmp-0123456789abcdef']) {
      await writeFile(join(dir, name), 'x');
    }

    await storage.onModuleInit();

    await expect(readdir(dir)).resolves.toEqual([
      PHOTO_STORAGE_MARKER,
      key,
      'notes.tmp-0123456789abcdef',
    ]);
  });

  it('the marker is not a photo: neither listed nor deleted', async () => {
    const past = new Date('2026-01-01T10:00:00Z');
    await utimes(join(dir, PHOTO_STORAGE_MARKER), past, past);

    await expect(collect(storage.listOlderThan(new Date('2026-01-01T12:00:00Z')))).resolves.toEqual(
      [[]],
    );
    await expect(storage.delete(PHOTO_STORAGE_MARKER)).resolves.toBe('not_found');
    await expect(readdir(dir)).resolves.toEqual([PHOTO_STORAGE_MARKER]);
  });

  describe('write', () => {
    it('stores the bytes under the key and leaves no temp file', async () => {
      await storage.write('k1', Buffer.from('webp-bytes'));

      await expect(readFile(join(dir, 'k1'), 'utf8')).resolves.toBe('webp-bytes');
      await expect(readdir(dir)).resolves.toEqual([PHOTO_STORAGE_MARKER, 'k1']);
    });

    it('an existing key is an error and keeps the old object', async () => {
      await storage.write('k1', Buffer.from('first'));

      await expect(storage.write('k1', Buffer.from('second'))).rejects.toBeInstanceOf(
        PhotoStorageUnavailableError,
      );
      await expect(readFile(join(dir, 'k1'), 'utf8')).resolves.toBe('first');
      await expect(readdir(dir)).resolves.toEqual([PHOTO_STORAGE_MARKER, 'k1']);
    });

    it('a missing folder is unavailable', async () => {
      await expect(
        storageFor(join(root, 'nope')).write('k1', Buffer.from('x')),
      ).rejects.toBeInstanceOf(PhotoStorageUnavailableError);
    });

    it.each(['../escape', 'a/b', 'k.tmp-1'])('refuses the key %j', async (key) => {
      await expect(storage.write(key, Buffer.from('x'))).rejects.toThrow('Invalid photo key');
    });
  });

  describe('delete', () => {
    it('deleted, then not_found on a repeat', async () => {
      await writeFile(join(dir, 'k1'), 'x');

      await expect(storage.delete('k1')).resolves.toBe('deleted');
      await expect(storage.delete('k1')).resolves.toBe('not_found');
      await expect(readdir(dir)).resolves.toEqual([PHOTO_STORAGE_MARKER]);
    });

    it('an invalid key is not_found without touching the disk', async () => {
      await writeFile(join(root, 'secret'), 'stays');

      await expect(storage.delete('../secret')).resolves.toBe('not_found');
      await expect(readFile(join(root, 'secret'), 'utf8')).resolves.toBe('stays');
    });

    it('a missing folder is unavailable, not not_found', async () => {
      await expect(storageFor(join(root, 'nope')).delete('k1')).rejects.toBeInstanceOf(
        PhotoStorageUnavailableError,
      );
    });
  });

  describe('listOlderThan', () => {
    const at = new Date('2026-01-01T12:00:00Z');
    const age = async (name: string, mtime: Date) => {
      await writeFile(join(dir, name), 'x');
      await utimes(join(dir, name), mtime, mtime);
    };

    it('returns only keys written before the moment, skipping temp files and folders', async () => {
      await age('old', new Date('2026-01-01T10:00:00Z'));
      await age('new', new Date('2026-01-01T12:30:00Z'));
      await age('old.tmp-ab', new Date('2026-01-01T10:00:00Z'));
      await mkdir(join(dir, 'folder'));

      await expect(collect(storage.listOlderThan(at))).resolves.toEqual([['old']]);
    });

    it('a missing folder is unavailable', async () => {
      await expect(
        collect(storageFor(join(root, 'nope')).listOlderThan(at)),
      ).rejects.toBeInstanceOf(PhotoStorageUnavailableError);
    });

    it('a folder without photos gives one empty page', async () => {
      await expect(collect(storage.listOlderThan(at))).resolves.toEqual([[]]);
    });

    const oldPhotos = async (count: number): Promise<string[]> => {
      const names = Array.from({ length: count }, (_, i) => `k${i}`);
      await Promise.all(names.map((name) => age(name, new Date('2026-01-01T10:00:00Z'))));
      return names;
    };

    it('without old photos yields per page of entries read, so a scan can stop', async () => {
      const names = Array.from({ length: ORPHAN_PAGE_SIZE }, (_, i) => `k${i}`);
      await Promise.all(names.map((name) => age(name, new Date('2026-01-01T12:30:00Z'))));

      // The marker is the one entry over the page size.
      await expect(collect(storage.listOlderThan(at))).resolves.toEqual([[], []]);
    });

    it('splits the keys into pages of the page size and the rest', async () => {
      const names = await oldPhotos(ORPHAN_PAGE_SIZE + 1);

      const pages = await collect(storage.listOlderThan(at));

      // Where the marker falls in the read order decides the split.
      expect(pages).toHaveLength(2);
      expect(Math.max(...pages.map((page) => page.length))).toBeLessThanOrEqual(ORPHAN_PAGE_SIZE);
      expect(pages.flat().sort()).toEqual(names.sort());
    });

    it('gives the first page, then a failure of the folder read is unavailable', async () => {
      const names = await oldPhotos(ORPHAN_PAGE_SIZE);
      const brokenDir = async function* () {
        for (const name of names) yield await Promise.resolve({ name });
        throw Object.assign(new Error('disk'), { code: 'EIO' });
      };
      jest
        .mocked(fs.opendir)
        .mockResolvedValueOnce(brokenDir() as unknown as Awaited<ReturnType<typeof fs.opendir>>);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const seen: string[][] = [];

      const scan = async () => {
        for await (const page of storage.listOlderThan(at)) seen.push(page);
      };

      await expect(scan()).rejects.toMatchObject({ errorCode: 'EIO' });
      expect(seen.map((page) => page.length)).toEqual([ORPHAN_PAGE_SIZE]);
      jest.restoreAllMocks();
    });
  });
});
