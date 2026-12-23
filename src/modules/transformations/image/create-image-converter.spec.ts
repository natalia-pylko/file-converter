import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createImageConverter } from './create-image-converter';
import { DEFAULT_BACKGROUND, DEFAULT_QUALITY } from './image-format.constants';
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

  it('an SVG goes to the process unchecked, with the requested sides and the defaults', async () => {
    const run = jest.fn().mockResolvedValue({ ok: true, size: 10, width: 80, height: 40 });
    const processes = { run } as unknown as ImageConversionProcesses;
    const inputPath = join(dir, 'input.svg');
    // Not even XML: the content is the process's to check.
    await writeFile(inputPath, 'not an svg');
    const converter = createImageConverter('svg', 'png', processes, 1024);

    const outcome = await converter.convert({
      inputPath,
      outputPath: join(dir, 'output.png'),
      signal: new AbortController().signal,
      options: { width: 80 },
    });

    expect(outcome).toMatchObject({ ok: true, width: 80, height: 40, contentType: 'image/png' });
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'svg',
        inputPath,
        width: 80,
        height: undefined,
        quality: DEFAULT_QUALITY,
        background: DEFAULT_BACKGROUND,
      }),
      expect.any(AbortSignal),
    );
  });
});
