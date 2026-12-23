import sharp from 'sharp';

// Relative on purpose: this code also runs in a child process, which does not know the `@/` alias.
import { detectImageFormat } from '../../../../core/image/detect-image-format';
import { MAX_PIXELS } from '../image-format.constants';
import type { ConvertedImage, ImageEncoding, ImageTarget } from '../image-format.types';
import { checkSvg } from '../svg/check-svg';
import { readSvgSize } from '../svg/read-svg-size';
import { RENDER_DPI, SHARP_BASE_DPI } from '../svg/svg.constants';
import { resolveSvgSize } from '../svg/resolve-svg-size';
import { setSvgSize } from '../svg/set-svg-size';

/** Course 4.2.2 §1.2.3–4: safe → sized → rasterized; JPEG gets the background under transparency. */
export async function convertSvg(
  target: ImageTarget,
  bytes: Buffer,
  encoding: ImageEncoding,
): Promise<ConvertedImage> {
  // A raster file renamed to .svg is another format (415), not a damaged SVG.
  if (detectImageFormat(bytes) !== null) {
    return { ok: false, code: 'content_mismatch' };
  }
  const checked = checkSvg(bytes);
  if (!checked.ok) {
    return checked;
  }
  const { intrinsic } = readSvgSize(checked.root.attributes);
  const size = resolveSvgSize({ width: encoding.width, height: encoding.height }, intrinsic);
  if (!size) {
    return { ok: false, code: 'unsupported_dimensions' };
  }
  const scale = SHARP_BASE_DPI / RENDER_DPI;
  const root = { width: size.width * scale, height: size.height * scale };
  // No declared size: a viewBox of the result keeps one unit of the content at one pixel.
  const svg = setSvgSize(checked.text, checked.root, root, intrinsic ?? size);
  const image = sharp(svg, { density: RENDER_DPI, limitInputPixels: MAX_PIXELS, failOn: 'error' });
  const encoded =
    target === 'jpeg'
      ? image.flatten({ background: encoding.background }).jpeg({ quality: encoding.quality })
      : image.png();
  const result = await encoded.toBuffer({ resolveWithObject: true }).catch(() => null);
  return result
    ? { ok: true, bytes: result.data, width: result.info.width, height: result.info.height }
    : { ok: false, code: 'corrupted_image' };
}
