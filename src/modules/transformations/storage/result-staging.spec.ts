import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';

import { ResultStaging } from './result-staging';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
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
    key = randomUUID();
  });

  afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  const read = async (): Promise<string | null> => {
    const stream = await staging.open(key);
    return stream && (await buffer(stream)).toString('utf8');
  };

  it('put then open gives the bytes, also after the source is gone', async () => {
    await staging.put(key, source);
    await rm(source);

    await expect(read()).resolves.toBe('converted');
    await expect(readdir(join(root, 'storage', 'staging'))).resolves.toEqual([key]);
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
    await expect(staging.open(key)).resolves.toBeNull();
  });

  it('remove deletes the copy and does not throw on a repeat', async () => {
    await staging.put(key, source);

    await staging.remove(key);

    await expect(readdir(join(root, 'storage', 'staging'))).resolves.toEqual([]);
    await expect(staging.remove(key)).resolves.toBeUndefined();
  });
});
