import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createImageConverter } from './create-image-converter';
import type { ImageConversionProcesses } from './process/image-conversion.processes';

describe('createImageConverter', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'image-converter-'));
  });

  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('a file of another format is refused without a process', async () => {
    const run = jest.fn();
    const processes = { run } as unknown as ImageConversionProcesses;
    const inputPath = join(dir, 'input.png');
    await writeFile(inputPath, 'not an image');
    const converter = createImageConverter('png', 'jpeg', processes, 1024);

    const outcome = await converter.convert({
      inputPath,
      outputPath: join(dir, 'output.jpeg'),
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ ok: false, code: 'content_mismatch' });
    expect(run).not.toHaveBeenCalled();
  });
});
