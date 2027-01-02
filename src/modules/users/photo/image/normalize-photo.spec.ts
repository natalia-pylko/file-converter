import sharp from 'sharp';

import { InvalidPhotoException, UnsupportedPhotoTypeException } from '../user-photo.exceptions';
import { normalizePhoto } from './normalize-photo';

const solid = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#3a7' } });

const reasonOf = async (promise: Promise<unknown>): Promise<string> => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(InvalidPhotoException);
  return (error as InvalidPhotoException).reason;
};

describe('normalizePhoto', () => {
  it.each([
    ['image/jpeg', () => solid(300, 200).jpeg().toBuffer()],
    ['image/png', () => solid(300, 200).png().toBuffer()],
    ['image/webp', () => solid(300, 200).webp().toBuffer()],
  ])('%s becomes a WebP of the same size', async (mime, make) => {
    const out = await normalizePhoto(await make(), mime);

    const meta = await sharp(out).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 300, height: 200 });
  });

  it('fits a large image into 1024x1024 keeping the proportions', async () => {
    const out = await normalizePhoto(await solid(3000, 2000).jpeg().toBuffer(), 'image/jpeg');

    expect(await sharp(out).metadata()).toMatchObject({ width: 1024, height: 683 });
  });

  it('does not enlarge a small image', async () => {
    const out = await normalizePhoto(await solid(64, 64).png().toBuffer(), 'image/png');

    expect(await sharp(out).metadata()).toMatchObject({ width: 64, height: 64 });
  });

  it('applies EXIF orientation and drops EXIF and ICC', async () => {
    const input = await solid(300, 100)
      .jpeg()
      .withMetadata({ orientation: 6, icc: 'p3', exif: { IFD0: { Copyright: 'gps-secret' } } })
      .toBuffer();
    const before = await sharp(input).metadata();
    expect(before.exif).toBeDefined();
    expect(before.icc).toBeDefined();

    const out = await normalizePhoto(input, 'image/jpeg');

    const meta = await sharp(out).metadata();
    expect(meta).toMatchObject({ width: 100, height: 300 });
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(out.includes(Buffer.from('gps-secret'))).toBe(false);
  });

  describe('415', () => {
    it.each([
      ['a PNG declared as JPEG', () => solid(100, 100).png().toBuffer(), 'image/jpeg'],
      ['a JPEG declared as image/jpg', () => solid(100, 100).jpeg().toBuffer(), 'image/jpg'],
      ['a GIF', () => solid(100, 100).gif().toBuffer(), 'image/gif'],
      ['a GIF declared as PNG', () => solid(100, 100).gif().toBuffer(), 'image/png'],
      [
        'an SVG',
        () => Promise.resolve(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
        'image/svg+xml',
      ],
    ])('%s', async (_case, make, mime) => {
      await expect(normalizePhoto(await make(), mime)).rejects.toBeInstanceOf(
        UnsupportedPhotoTypeException,
      );
    });
  });

  describe('400', () => {
    it('a truncated JPEG is corrupt', async () => {
      const bytes = await solid(300, 200).jpeg().toBuffer();

      const promise = normalizePhoto(bytes.subarray(0, 200), 'image/jpeg');

      expect(await reasonOf(promise)).toBe('corrupt');
      // The decoder's error stays for debugging, the body has only the shared message.
      const error = (await promise.catch((e: unknown) => e)) as InvalidPhotoException;
      expect(error.cause).toBeInstanceOf(Error);
      expect(JSON.stringify(error.getResponse())).not.toContain((error.cause as Error).message);
    });

    it.each([
      [63, 63],
      [64, 63],
      [4097, 100],
      [5000, 10],
    ])('%ix%i is outside the size limits', async (width, height) => {
      const bytes = await solid(width, height).png().toBuffer();

      expect(await reasonOf(normalizePhoto(bytes, 'image/png'))).toBe('dimensions');
    });

    it('an animated WebP is rejected', async () => {
      const frame = (color: string) =>
        sharp({ create: { width: 100, height: 100, channels: 3, background: color } })
          .png()
          .toBuffer();
      const animated = await sharp([await frame('#f00'), await frame('#00f')], {
        join: { animated: true },
      })
        .webp()
        .toBuffer();

      expect(await reasonOf(normalizePhoto(animated, 'image/webp'))).toBe('animated');
    });

    it('an APNG is rejected', async () => {
      const still = await solid(100, 100).png().toBuffer();
      // acTL right after IHDR (8 signature + 25 IHDR chunk bytes).
      const actl = Buffer.from([
        0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
      ]);
      const apng = Buffer.concat([still.subarray(0, 33), actl, still.subarray(33)]);

      expect(await reasonOf(normalizePhoto(apng, 'image/png'))).toBe('animated');
    });
  });
});
