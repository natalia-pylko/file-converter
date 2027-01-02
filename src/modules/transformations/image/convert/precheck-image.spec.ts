import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';

import { precheckImage } from './precheck-image';

const solid = () => sharp({ create: { width: 8, height: 8, channels: 3, background: '#33aa77' } });

describe('precheckImage', () => {
  let dir: string;
  let png: Buffer;
  let jpeg: Buffer;
  const file = async (bytes: Buffer) => {
    const path = join(dir, `${Math.random()}.bin`);
    await writeFile(path, bytes);
    return path;
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'precheck-'));
    png = await solid().png().toBuffer();
    jpeg = await solid().jpeg().toBuffer();
  });

  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('a PNG and a JPEG pass', async () => {
    expect(await precheckImage(await file(png), 'png')).toBeNull();
    expect(await precheckImage(await file(jpeg), 'jpeg')).toBeNull();
  });

  it.each([
    ['a JPEG named .png', () => jpeg, 'png'],
    ['a PNG named .jpeg', () => png, 'jpeg'],
    ['a file shorter than a signature', () => Buffer.from([0x89, 0x50]), 'png'],
    ['an empty file', () => Buffer.alloc(0), 'jpeg'],
  ] as const)('%s → content_mismatch', async (_case, bytes, source) => {
    expect(await precheckImage(await file(bytes()), source)).toBe('content_mismatch');
  });

  it('an animated PNG → animated_image', async () => {
    // acTL right after IHDR (8 signature + 25 IHDR chunk bytes).
    const actl = Buffer.from([
      0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const animated = Buffer.concat([png.subarray(0, 33), actl, png.subarray(33)]);

    expect(await precheckImage(await file(animated), 'png')).toBe('animated_image');
  });

  it('a missing file → temp_area_unavailable', async () => {
    expect(await precheckImage(join(dir, 'missing.png'), 'png')).toBe('temp_area_unavailable');
  });
});
