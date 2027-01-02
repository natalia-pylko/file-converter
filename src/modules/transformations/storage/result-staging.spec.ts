import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';

import { Logger } from '@nestjs/common';

import { createStorageMarker } from '@/core/storage/storage-marker';

import { ResultStaging } from './result-staging';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';

import { STORAGE_MARKER } from './result-storage.constants';
import type { ResultStorageSettings } from './result-storage.settings';

describe('ResultStaging', () => {
  let root: string;
  let source: string;
  let staging: ResultStaging;
  let key: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'staging-'));
    source = join(root, 'output');
    await writeFile(source, 'converted');
    staging = new ResultStaging({ dir: join(root, 'storage') } as ResultStorageSettings);
    await createStorageMarker(join(root, 'storage'), STORAGE_MARKER);
    key = randomUUID();
  });

  afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  const read = async (): Promise<string | null> => {
    const staged = await staging.open(key);
    return staged && (await buffer(staged.stream)).toString('utf8');
  };

  it('put then open gives the bytes, also after the source is gone', async () => {
    await staging.put(key, source);
    await rm(source);

    await expect(read()).resolves.toBe('converted');
    await expect(readdir(join(root, 'storage', 'staging'))).resolves.toEqual([key]);
  });

  it('open gives the size of the copy', async () => {
    await staging.put(key, source);

    const staged = await staging.open(key);
    staged?.stream.destroy();

    expect(staged?.size).toBe('converted'.length);
  });

  it('a second put of the key throws and keeps the first copy', async () => {
    await staging.put(key, source);
    await writeFile(source, 'other');

    await expect(staging.put(key, source)).rejects.toBeInstanceOf(ResultStorageUnavailableError);
    await expect(read()).resolves.toBe('converted');
  });

  it('a missing source throws', async () => {
    await expect(staging.put(key, join(root, 'nope'))).rejects.toMatchObject({
      errorCode: 'ENOENT',
    });
  });

  it('open of a missing copy is null', async () => {
    await staging.put(randomUUID(), source);

    await expect(staging.open(key)).resolves.toBeNull();
  });

  it('remove deletes the copy and does not throw on a repeat', async () => {
    await staging.put(key, source);

    await expect(staging.remove(key)).resolves.toBe(true);

    await expect(readdir(join(root, 'storage', 'staging'))).resolves.toEqual([]);
    await expect(staging.remove(key)).resolves.toBe(true);
  });

  it('remove reports a copy it could not delete, the log has no key', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    // `rm` without `recursive` refuses a folder.
    await mkdir(join(root, 'storage', 'staging', key), { recursive: true });

    await expect(staging.remove(key)).resolves.toBe(false);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(key);
    warn.mockRestore();
  });

  it('without the marker put creates nothing and open is an outage', async () => {
    await staging.put(randomUUID(), source);
    await rm(join(root, 'storage', STORAGE_MARKER));
    const before = await readdir(join(root, 'storage', 'staging'));

    await expect(staging.put(key, source)).rejects.toMatchObject({ errorCode: 'not_mounted' });
    await expect(staging.open(key)).rejects.toMatchObject({ errorCode: 'not_mounted' });

    await expect(readdir(join(root, 'storage', 'staging'))).resolves.toEqual(before);
  });

  it('a missing folder is an outage, not a missing copy', async () => {
    await expect(staging.open(key)).rejects.toBeInstanceOf(ResultStorageUnavailableError);
  });

  it('lists only copies older than the given time', async () => {
    const old = randomUUID();
    await staging.put(old, source);
    await staging.put(key, source);
    const copies = join(root, 'storage', 'staging');
    await writeFile(join(copies, 'foreign.txt'), 'x');
    const hour = 3_600_000;
    const at = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms);
    await utimes(join(copies, old), at(0), at(0));
    await utimes(join(copies, 'foreign.txt'), at(0), at(0));
    await utimes(join(copies, key), at(2 * hour), at(2 * hour));

    await expect(staging.listOlderThan(at(hour))).resolves.toEqual([old]);
  });

  it('no folder yet: nothing to list', async () => {
    await expect(staging.listOlderThan(new Date())).resolves.toEqual([]);
  });
  describe('on start', () => {
    const fresh = (createMarker: boolean) =>
      new ResultStaging({ dir: join(root, 'fresh'), createMarker } as ResultStorageSettings);

    it('creates the marker itself: works without the local storage (S3 driver)', async () => {
      const own = fresh(true);
      await own.onModuleInit();

      await expect(own.put(key, source)).resolves.toBeUndefined();
    });

    it('never creates the marker in production: a missing volume stays an outage', async () => {
      const own = fresh(false);
      await own.onModuleInit();

      await expect(own.put(key, source)).rejects.toMatchObject({ errorCode: 'not_mounted' });
    });

    it('a failure to create it does not stop the app', async () => {
      await writeFile(join(root, 'blocked'), 'a file, not a folder');
      const own = new ResultStaging({
        dir: join(root, 'blocked'),
        createMarker: true,
      } as ResultStorageSettings);
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      await expect(own.onModuleInit()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'transformation_staging_init_failed' }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain(root);
    });
  });
});
