import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { Logger } from '@nestjs/common';

import type { TransformationsSettings } from '../transformations.settings';
import { TempAreaUnavailableError } from './temp-area-unavailable.error';
import { TempFiles } from './temp-files';

const HOUR_MS = 3_600_000;
const ID = 'a'.repeat(32);

describe('TempFiles', () => {
  let root: string;
  let tempDir: string;
  let temp: TempFiles;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'temp-files-'));
    tempDir = join(root, 'nested', 'tmp');
    temp = new TempFiles({ tempDir } as TransformationsSettings);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it('creates the folder at startup and gives two new random names inside it', async () => {
    await temp.onModuleInit();

    const first = await temp.create();
    const second = await temp.create();

    const paths = [first.inputPath, first.outputPath, second.inputPath, second.outputPath];
    expect(new Set(paths).size).toBe(4);
    for (const path of paths) {
      expect(dirname(path)).toBe(tempDir);
    }
    expect(basename(first.inputPath)).toMatch(/^[0-9a-f]{32}\.input$/);
    expect(basename(first.outputPath)).toMatch(/^[0-9a-f]{32}\.output$/);
  });

  it('dispose removes both files of its own pair; a repeat is harmless', async () => {
    await temp.onModuleInit();
    const mine = await temp.create();
    const other = await temp.create();
    await writeFile(mine.inputPath, 'in');
    await writeFile(mine.outputPath, 'out');
    await writeFile(other.inputPath, 'other');

    await mine.dispose();
    await mine.dispose();

    expect(await readdir(tempDir)).toEqual([basename(other.inputPath)]);
  });

  it('a pair without an output file is disposed too', async () => {
    await temp.onModuleInit();
    const pair = await temp.create();
    await writeFile(pair.inputPath, 'in');

    await pair.dispose();

    expect(await readdir(tempDir)).toEqual([]);
  });

  it('dispose never throws: a failure is logged without the path', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await temp.onModuleInit();
    const pair = await temp.create();
    await rm(pair.inputPath, { force: true });
    // A folder in place of the file: `rm` without `recursive` refuses it.
    await mkdir(pair.inputPath);

    await expect(pair.dispose()).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'transformation_temp_cleanup_failed' }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(basename(pair.inputPath));
  });

  it('the disk refuses → TempAreaUnavailableError without the path', async () => {
    // A file where the folder should be.
    await writeFile(join(root, 'nested'), 'x');

    const failure = await temp.create().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(TempAreaUnavailableError);
    expect((failure as Error).message).not.toContain(root);
  });

  it('an unusable folder does not stop the startup', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    await writeFile(join(root, 'nested'), 'x');

    await expect(temp.onModuleInit()).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'transformation_temp_unavailable' }),
    );
  });

  it('startup removes only its own files older than an hour', async () => {
    await mkdir(tempDir, { recursive: true });
    const put = async (name: string, ageMs: number) => {
      const path = join(tempDir, name);
      await writeFile(path, 'x');
      const time = new Date(Date.now() - ageMs);
      await utimes(path, time, time);
    };
    await put(`${ID}.input`, 2 * HOUR_MS);
    await put(`${ID}.output`, 2 * HOUR_MS);
    await put(`${'b'.repeat(32)}.input`, HOUR_MS / 2);
    await put('notes.txt', 2 * HOUR_MS);
    await put(`${ID}.input.bak`, 2 * HOUR_MS);

    await temp.onModuleInit();

    expect((await readdir(tempDir)).sort()).toEqual([
      `${ID}.input.bak`,
      `${'b'.repeat(32)}.input`,
      'notes.txt',
    ]);
  });
});
