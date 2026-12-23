import { crc32 } from 'node:zlib';

import sharp from 'sharp';

import { DEFAULT_BACKGROUND, DEFAULT_QUALITY } from '../image-format.constants';
import type { ConvertedImage, ImageSource, ImageTarget } from '../image-format.types';
import { convertImage } from './convert-image';

/** SVG has its own spec: `convert-svg.spec.ts`. */
type RasterSource = Exclude<ImageSource, 'svg'>;

const DEFAULTS = { quality: DEFAULT_QUALITY, background: DEFAULT_BACKGROUND };

const solid = (width: number, height: number, background = '#33aa77') =>
  sharp({ create: { width, height, channels: 3, background } });
const transparent = () =>
  sharp({
    create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toBuffer();
/** Every pixel differs, so the JPEG quality is visible in the size. */
const noise = () =>
  sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: '#000',
      noise: { type: 'gaussian', mean: 128, sigma: 50 },
    },
  })
    .png()
    .toBuffer();

const convert = (
  source: ImageSource,
  bytes: Buffer,
  encoding: Partial<typeof DEFAULTS> = {},
): Promise<ConvertedImage> => {
  const target: ImageTarget = source === 'png' ? 'jpeg' : 'png';
  return convertImage(source, target, bytes, { ...DEFAULTS, ...encoding });
};
const converted = async (result: Promise<ConvertedImage>) => {
  const image = await result;
  if (!image.ok) throw new Error(`not converted: ${image.code}`);
  return image;
};
const firstPixel = async (bytes: Buffer): Promise<number[]> => [
  ...(await sharp(bytes).raw().toBuffer()).subarray(0, 3),
];

/** The same PNG with other dimensions in its header. */
const withHeaderSize = (png: Buffer, width: number, height: number): Buffer => {
  const copy = Buffer.from(png);
  copy.writeUInt32BE(width, 16);
  copy.writeUInt32BE(height, 20);
  copy.writeUInt32BE(crc32(copy.subarray(12, 29)), 29);
  return copy;
};

/** A deflated grey ICC profile with gamma 1.8: grey 120 in it is 139 in sRGB. */
const GREY_PROFILE = Buffer.from(
  'eNpjYGB0YQACJgEGhty8kiL3IMfIiMgoBQYkkJhcXMCAF3y7xsAIoi/rMpAOWFJSi5OB9BYgji8vKShhYGAUAbJFsk' +
    'OCnIFsDSBbILmgCCRuAWTzQNWDAGt6UWolA5UBwv8IfyWXFpVBpRkZzzIwlKRWlIDDJimZAQA4XB3x',
  'base64',
);
const withGreyProfile = (png: Buffer): Buffer => {
  const data = Buffer.concat([Buffer.from('iCCPgrey\0\0', 'latin1'), GREY_PROFILE]);
  const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length - 4);
  crc.writeUInt32BE(crc32(data));
  // Right after the header chunk.
  return Buffer.concat([png.subarray(0, 33), length, data, crc, png.subarray(33)]);
};

describe('convertImage', () => {
  it.each<[RasterSource, ImageTarget]>([
    ['png', 'jpeg'],
    ['jpeg', 'png'],
  ])('%s → %s of the same size', async (source, target) => {
    const image = await converted(convert(source, await solid(30, 20)[source]().toBuffer()));

    expect(image).toMatchObject({ width: 30, height: 20 });
    expect(await sharp(image.bytes).metadata()).toMatchObject({
      format: target,
      width: 30,
      height: 20,
    });
  });

  describe('JPEG options', () => {
    it.each([
      ['white by default', undefined, 255],
      ['the given color', '#000000', 0],
    ])('transparent pixels become %s', async (_case, background, channel) => {
      const encoding = background ? { background } : {};

      const { bytes } = await converted(convert('png', await transparent(), encoding));

      for (const value of await firstPixel(bytes)) {
        expect(Math.abs(value - channel)).toBeLessThanOrEqual(2);
      }
    });

    it.each([
      ['8-bit', 'b-w', 'uchar'],
      ['16-bit', 'grey16', 'ushort'],
    ])('a grey %s PNG takes a colored background', async (_case, space, depth) => {
      const png = await sharp(await transparent())
        .toColourspace(space)
        .png()
        .toBuffer();
      expect(await sharp(png).metadata()).toMatchObject({ space, depth, channels: 2 });

      const { bytes } = await converted(convert('png', png, { background: '#0000ff' }));

      const [red, green, blue] = await firstPixel(bytes);
      expect(red).toBeLessThanOrEqual(5);
      expect(green).toBeLessThanOrEqual(5);
      expect(blue).toBeGreaterThanOrEqual(250);
    });

    it.each([
      ['opaque', 1, [139, 139, 139]],
      ['transparent', 0, [0, 0, 255]],
    ])('a grey %s PNG with a color profile', async (_case, alpha, expected) => {
      const grey = sharp({
        create: {
          width: 16,
          height: 16,
          channels: 4,
          background: { r: 120, g: 120, b: 120, alpha },
        },
      });
      const png = withGreyProfile(await grey.toColourspace('b-w').png().toBuffer());
      expect(await sharp(png).metadata()).toMatchObject({
        space: 'b-w',
        icc: expect.any(Buffer) as Buffer,
      });

      const { bytes } = await converted(convert('png', png, { background: '#0000ff' }));

      const pixel = await firstPixel(bytes);
      pixel.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(5));
    });

    it('quality changes the size of the result', async () => {
      const png = await noise();

      const low = await converted(convert('png', png, { quality: 1 }));
      const high = await converted(convert('png', png, { quality: 100 }));

      expect(low.bytes.length).toBeLessThan(high.bytes.length);
    });
  });

  it('applies EXIF orientation and drops EXIF, GPS and ICC', async () => {
    const input = await solid(300, 200)
      .jpeg()
      .withMetadata({
        orientation: 6,
        icc: 'p3',
        exif: { IFD0: { Copyright: 'exif-secret' }, IFD3: { GPSLatitudeRef: 'N' } },
      })
      .toBuffer();
    expect(await sharp(input).metadata()).toMatchObject({
      orientation: 6,
      exif: expect.any(Buffer) as Buffer,
      icc: expect.any(Buffer) as Buffer,
    });

    const image = await converted(convert('jpeg', input));

    expect(image).toMatchObject({ width: 200, height: 300 });
    const meta = await sharp(image.bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(image.bytes.includes('exif-secret')).toBe(false);
  });

  it('a 16-bit PNG becomes an ordinary JPEG', async () => {
    const input = await solid(8, 8).toColourspace('rgb16').png().toBuffer();
    expect(await sharp(input).metadata()).toMatchObject({ depth: 'ushort' });

    const { bytes } = await converted(convert('png', input));

    expect(await sharp(bytes).metadata()).toMatchObject({ format: 'jpeg', depth: 'uchar' });
  });

  it('a CMYK JPEG becomes an RGB PNG', async () => {
    const input = await solid(8, 8).toColourspace('cmyk').jpeg().toBuffer();
    expect(await sharp(input).metadata()).toMatchObject({ space: 'cmyk' });

    const { bytes } = await converted(convert('jpeg', input));

    expect(await sharp(bytes).metadata()).toMatchObject({ format: 'png', space: 'srgb' });
  });

  describe('dimensions', () => {
    it.each([
      [1, 1],
      [4096, 1],
      [1, 4096],
    ])('%ix%i passes', async (width, height) => {
      const input = await solid(width, height).png().toBuffer();

      expect(await convert('png', input)).toMatchObject({ ok: true, width, height });
    });

    it.each([
      [4097, 1],
      [1, 4097],
    ])('%ix%i is refused', async (width, height) => {
      const input = await solid(width, height).png().toBuffer();

      expect(await convert('png', input)).toEqual({ ok: false, code: 'unsupported_dimensions' });
    });

    it('a small file that claims 100000x100000 is refused by its header', async () => {
      const bomb = withHeaderSize(await solid(1, 1).png().toBuffer(), 100_000, 100_000);

      expect(await convert('png', bomb)).toEqual({ ok: false, code: 'unsupported_dimensions' });
    });
  });

  it.each<RasterSource>(['png', 'jpeg'])('a truncated %s is corrupted', async (source) => {
    const bytes = await solid(300, 200)[source]().toBuffer();

    for (const length of [bytes.length >> 1, 12]) {
      expect(await convert(source, bytes.subarray(0, length))).toEqual({
        ok: false,
        code: 'corrupted_image',
      });
    }
  });

  it.each<[string, ImageSource, () => Promise<Buffer>]>([
    ['a JPEG named .png', 'png', () => solid(8, 8).jpeg().toBuffer()],
    ['a PNG named .jpg', 'jpeg', () => solid(8, 8).png().toBuffer()],
    ['a WebP named .png', 'png', () => solid(8, 8).webp().toBuffer()],
    ['text named .png', 'png', () => Promise.resolve(Buffer.from('not an image'))],
  ])('%s does not match its extension', async (_case, source, make) => {
    expect(await convert(source, await make())).toEqual({ ok: false, code: 'content_mismatch' });
  });

  it('an animated PNG is refused', async () => {
    const still = await solid(8, 8).png().toBuffer();
    // acTL right after IHDR (8 signature + 25 IHDR chunk bytes).
    const actl = Buffer.from([
      0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const animated = Buffer.concat([still.subarray(0, 33), actl, still.subarray(33)]);

    expect(await convert('png', animated)).toEqual({ ok: false, code: 'animated_image' });
  });
});
