import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';

import { Logger } from '@nestjs/common';

import { LocalResultStorage } from './local-result-storage';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import { STORAGE_MARKER } from './result-storage.constants';
import type { ResultStorageSettings } from './result-storage.settings';

const content = (text: string): Readable => Readable.from([Buffer.from(text)]);

describe('LocalResultStorage', () => {
  let root: string;
  let objects: string;
  let storage: LocalResultStorage;
  let key: string;
  let logs: unknown[];

  beforeEach(async () => {
    logs = [];
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      logs.push(message);
    });
    root = await mkdtemp(join(tmpdir(), 'results-'));
    objects = join(root, 'objects');
    storage = new LocalResultStorage({ dir: root, createMarker: true } as ResultStorageSettings);
    await storage.onModuleInit();
    key = randomUUID();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('creates the objects folder on start', async () => {
    await expect(stat(objects).then((info) => info.isDirectory())).resolves.toBe(true);
  });

  it('save then read returns the same bytes and the size', async () => {
    await storage.save(key, content('result-bytes'), 1);

    const result = await storage.read(key);

    expect(result).toMatchObject({ status: 'found', size: 12 });
    if (result.status === 'found') {
      await expect(buffer(result.stream)).resolves.toEqual(Buffer.from('result-bytes'));
    }
  });

  it('a repeated save of the key is success and keeps one file with the first content', async () => {
    await storage.save(key, content('first'), 1);

    await expect(storage.save(key, content('second'), 1)).resolves.toBeUndefined();

    await expect(readdir(objects)).resolves.toEqual([key]);
    await expect(readFile(join(objects, key), 'utf8')).resolves.toBe('first');
  });

  it('a stream that fails in the middle leaves neither object nor temp file', async () => {
    const broken = Readable.from(
      (function* () {
        yield Buffer.from('half');
        throw new Error('source failed');
      })(),
    );

    await expect(storage.save(key, broken, 1)).rejects.toBeInstanceOf(
      ResultStorageUnavailableError,
    );

    await expect(readdir(objects)).resolves.toEqual([]);
  });

  it.each(['../x', 'x', '', 'a/b'])('refuses the key %j and creates nothing', async (bad) => {
    await expect(storage.save(bad, content('x'), 1)).rejects.toMatchObject({
      errorCode: 'invalid_key',
    });
    await expect(storage.read(bad)).rejects.toMatchObject({ errorCode: 'invalid_key' });
    await expect(storage.delete(bad)).rejects.toMatchObject({ errorCode: 'invalid_key' });

    await expect(readdir(root)).resolves.toEqual([STORAGE_MARKER, 'objects']);
    await expect(readdir(objects)).resolves.toEqual([]);
  });

  it('read of a missing object is not_found', async () => {
    await expect(storage.read(key)).resolves.toEqual({ status: 'not_found' });
  });

  it('delete removes the object, a repeat is not_found', async () => {
    await storage.save(key, content('x'), 1);

    await expect(storage.delete(key)).resolves.toBe('deleted');
    await expect(storage.delete(key)).resolves.toBe('not_found');
    await expect(readdir(objects)).resolves.toEqual([]);
  });

  it('a removed folder is unavailable for every operation, the log has no key or path', async () => {
    await rm(objects, { recursive: true });

    await expect(storage.save(key, content('x'), 1)).rejects.toBeInstanceOf(
      ResultStorageUnavailableError,
    );
    await expect(storage.read(key)).rejects.toMatchObject({ errorCode: 'ENOENT' });
    await expect(storage.delete(key)).rejects.toMatchObject({ errorCode: 'ENOENT' });
    expect(logs).toHaveLength(3);
    expect(JSON.stringify(logs)).not.toContain(key);
    expect(JSON.stringify(logs)).not.toContain('results-');
  });

  it('without the marker nothing is "already gone": every operation is unavailable', async () => {
    await storage.save(key, content('x'), 1);
    await rm(join(root, STORAGE_MARKER));
    const absent = randomUUID();
    const source = content('y');

    await expect(storage.save(absent, source, 1)).rejects.toMatchObject({
      errorCode: 'not_mounted',
    });
    await expect(storage.read(absent)).rejects.toMatchObject({ errorCode: 'not_mounted' });
    await expect(storage.delete(absent)).rejects.toMatchObject({ errorCode: 'not_mounted' });

    expect(source.destroyed).toBe(true);
    await expect(readdir(objects)).resolves.toEqual([key]);
  });

  it('production start on an unmounted volume: logged, nothing is created', async () => {
    const mountPoint = join(root, 'mount');
    await mkdir(mountPoint);
    const production = new LocalResultStorage({
      dir: mountPoint,
      createMarker: false,
    } as ResultStorageSettings);

    await expect(production.onModuleInit()).resolves.toBeUndefined();

    await expect(readdir(mountPoint)).resolves.toEqual([]);
    expect(logs).toEqual([
      expect.objectContaining({ operation: 'init', errorCode: 'not_mounted' }),
    ]);
  });

  it('production start with the marker creates the objects folder', async () => {
    const volume = join(root, 'volume');
    await mkdir(volume);
    await writeFile(join(volume, STORAGE_MARKER), '');

    await new LocalResultStorage({
      dir: volume,
      createMarker: false,
    } as ResultStorageSettings).onModuleInit();

    await expect(readdir(volume)).resolves.toEqual([STORAGE_MARKER, 'objects']);
  });

  it('a start removes the writes a dead process left, and nothing else', async () => {
    await mkdir(objects, { recursive: true });
    const names = [key, `${key}.tmp-0123456789abcdef`, 'foreign.tmp-1'];
    for (const name of names) await writeFile(join(objects, name), 'x');

    await storage.onModuleInit();

    expect((await readdir(objects)).sort()).toEqual([key, 'foreign.tmp-1'].sort());
  });
});
