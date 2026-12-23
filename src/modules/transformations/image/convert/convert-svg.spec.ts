import sharp from 'sharp';

import { DEFAULT_BACKGROUND, DEFAULT_QUALITY } from '../image-format.constants';
import type { ImageEncoding, ImageTarget } from '../image-format.types';
import { convertSvg } from './convert-svg';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const DEFAULTS = { quality: DEFAULT_QUALITY, background: DEFAULT_BACKGROUND };
const RED_HALF = '<rect width="50%" height="100%" fill="#ff0000"/>';

const convert = (svg: string, target: ImageTarget = 'png', encoding: Partial<ImageEncoding> = {}) =>
  convertSvg(target, Buffer.from(svg), { ...DEFAULTS, ...encoding });

const converted = async (svg: string, target: ImageTarget = 'png', encoding = {}) => {
  const result = await convert(svg, target, encoding);
  if (!result.ok) throw new Error(result.code);
  return result;
};

const pixel = async (bytes: Buffer, left: number, top: number) => [
  ...(await sharp(bytes).extract({ left, top, width: 1, height: 1 }).raw().toBuffer()),
];

describe('convertSvg', () => {
  it.each([
    ['width and height', `<svg ${NS} width="200" height="100"/>`, {}, [200, 100]],
    ['only a viewBox', `<svg ${NS} viewBox="0 0 300 150"/>`, {}, [300, 150]],
    ['no size at all', `<svg ${NS}/>`, {}, [1024, 1024]],
    ['millimetres at 96 per inch', `<svg ${NS} width="10mm" height="5mm"/>`, {}, [38, 19]],
    [
      'a requested width keeps the ratio',
      `<svg ${NS} viewBox="0 0 300 150"/>`,
      { width: 60 },
      [60, 30],
    ],
    ['both requested', `<svg ${NS} width="10" height="10"/>`, { width: 30, height: 40 }, [30, 40]],
  ])('%s', async (_case, svg, encoding, [width, height]) => {
    const result = await converted(svg, 'png', encoding);

    expect([result.width, result.height]).toEqual([width, height]);
    expect(await sharp(result.bytes).metadata()).toMatchObject({ format: 'png', width, height });
  });

  it('the drawing scales with the size, not only the canvas', async () => {
    const { bytes } = await converted(`<svg ${NS} width="4" height="2">${RED_HALF}</svg>`, 'png', {
      width: 40,
    });

    expect(await pixel(bytes, 10, 10)).toEqual([255, 0, 0, 255]);
    expect((await pixel(bytes, 30, 10))[3]).toBe(0);
  });

  it('without a declared size, one unit of the content is one pixel', async () => {
    const image = await converted(
      `<svg ${NS}><rect width="100" height="100" fill="#ff0000"/></svg>`,
    );

    expect(image).toMatchObject({ width: 1024, height: 1024 });
    expect(await pixel(image.bytes, 98, 98)).toEqual([255, 0, 0, 255]);
    expect((await pixel(image.bytes, 110, 50))[3]).toBe(0);
  });

  it('content in millimetres fills a root of the same millimetres', async () => {
    const image = await converted(
      `<svg ${NS} width="10mm" height="10mm"><rect width="10mm" height="10mm" fill="#ff0000"/></svg>`,
    );

    expect(image).toMatchObject({ width: 38, height: 38 });
    expect(await pixel(image.bytes, 36, 36)).toEqual([255, 0, 0, 255]);
  });

  it('JPEG: transparency becomes the background, white by default', async () => {
    const svg = `<svg ${NS} width="20" height="10">${RED_HALF}</svg>`;
    const white = await converted(svg, 'jpeg');
    const green = await converted(svg, 'jpeg', { background: '#00ff00' });

    const [r, g, b] = await pixel(white.bytes, 15, 5);
    expect(Math.min(r, g, b)).toBeGreaterThan(245);
    const [gr, gg, gb] = await pixel(green.bytes, 15, 5);
    expect(gg).toBeGreaterThan(240);
    expect(Math.max(gr, gb)).toBeLessThan(15);
    expect(await sharp(white.bytes).metadata()).toMatchObject({ format: 'jpeg', hasAlpha: false });
  });

  it('quality changes the JPEG', async () => {
    const svg = `<svg ${NS} width="64" height="64"><circle cx="32" cy="32" r="30" fill="#3a7"/></svg>`;
    const low = await converted(svg, 'jpeg', { quality: 1 });
    const high = await converted(svg, 'jpeg', { quality: 100 });

    expect(low.bytes.length).toBeLessThan(high.bytes.length);
  });

  it('the result has no metadata', async () => {
    const { bytes } = await converted(
      `<svg ${NS} width="8" height="8"><metadata>me</metadata></svg>`,
    );

    const metadata = await sharp(bytes).metadata();
    expect(metadata.exif).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
  });

  it.each([
    ['unsafe', `<svg ${NS}><script/></svg>`, {}, 'unsafe_svg'],
    ['too large', `<svg ${NS} width="5000" height="10"/>`, {}, 'unsupported_dimensions'],
    [
      'a requested side too large by ratio',
      `<svg ${NS} viewBox="0 0 1 2"/>`,
      { width: 4000 },
      'unsupported_dimensions',
    ],
    ['damaged', `<svg ${NS}><g>`, {}, 'corrupted_image'],
    ['not an SVG', '<html xmlns="http://www.w3.org/1999/xhtml"/>', {}, 'content_mismatch'],
  ])('%s → %s', async (_case, svg, encoding, code) => {
    expect(await convert(svg, 'png', encoding)).toEqual({ ok: false, code });
  });

  it('a raster image sent as SVG → content_mismatch, not a damaged SVG', async () => {
    const png = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#000000' },
    })
      .png()
      .toBuffer();

    expect(await convertSvg('png', png, DEFAULTS)).toEqual({ ok: false, code: 'content_mismatch' });
  });
});
