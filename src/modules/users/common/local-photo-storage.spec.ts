import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import { Logger } from '@nestjs/common';

import { LocalPhotoStorage } from './local-photo-storage';
import { PhotoStorageUnavailableError } from './photo-storage.types';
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

  const storageFor = (photoDir: string, nodeEnv: UsersSettings['nodeEnv'] = 'test') =>
    new LocalPhotoStorage({ photoDir, nodeEnv } as UsersSettings);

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

  it.each(['development', 'test'] as const)(
    '%s: creates a missing photo folder on start, then works',
    async (nodeEnv) => {
      const fresh = storageFor(join(root, 'new', 'photos'), nodeEnv);

      await fresh.onModuleInit();
      await fresh.write('k1', Buffer.from('x'));

      await expect(readdir(join(root, 'new', 'photos'))).resolves.toEqual(['k1']);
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
        [{ message: 'Photo storage folder is missing', event: 'users_photo_storage_missing' }],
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

  describe('write', () => {
    it('stores the bytes under the key and leaves no temp file', async () => {
      await storage.write('k1', Buffer.from('webp-bytes'));

      await expect(readFile(join(dir, 'k1'), 'utf8')).resolves.toBe('webp-bytes');
      await expect(readdir(dir)).resolves.toEqual(['k1']);
    });

    it('an existing key is an error and keeps the old object', async () => {
      await storage.write('k1', Buffer.from('first'));

      await expect(storage.write('k1', Buffer.from('second'))).rejects.toBeInstanceOf(
        PhotoStorageUnavailableError,
      );
      await expect(readFile(join(dir, 'k1'), 'utf8')).resolves.toBe('first');
      await expect(readdir(dir)).resolves.toEqual(['k1']);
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
      await expect(readdir(dir)).resolves.toEqual([]);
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

      await expect(storage.listOlderThan(at)).resolves.toEqual(['old']);
    });

    it('a missing folder is unavailable', async () => {
      await expect(storageFor(join(root, 'nope')).listOlderThan(at)).rejects.toBeInstanceOf(
        PhotoStorageUnavailableError,
      );
    });
  });
});
