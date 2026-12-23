import sharp, { type Metadata } from 'sharp';

// Relative on purpose: this code also runs in a child process, which does not know the `@/` alias.
import { detectImageFormat } from '../../../../core/image/detect-image-format';
import { isAnimatedPng } from '../../../../core/image/is-animated-png';
import type { ImageErrorCode } from '../../converter.types';
import { MAX_PIXELS, MAX_SIDE } from '../image-format.constants';
import type {
  ConvertedImage,
  ImageEncoding,
  ImageSource,
  ImageTarget,
} from '../image-format.types';
import { convertSvg } from './convert-svg';

/** Course 4.2.2 §1.3: content proved → dimensions from the header → decoded and encoded anew. */
export async function convertImage(
  // `svg` joins `ImageSource` with the route (plan step 8).
  source: ImageSource | 'svg',
  target: ImageTarget,
  bytes: Buffer,
  encoding: ImageEncoding,
): Promise<ConvertedImage> {
  if (source === 'svg') {
    return convertSvg(target, bytes, encoding);
  }
  if (detectImageFormat(bytes) !== source) {
    return refused('content_mismatch');
  }
  if (source === 'png' && isAnimatedPng(bytes)) {
    return refused('animated_image');
  }
  // No pixel limit here: only the header is read, and an oversized image gets its own code.
  const header = await sharp(bytes, { limitInputPixels: false, failOn: 'error' })
    .metadata()
    .catch(() => null);
  if (!header) {
    return refused('corrupted_image');
  }
  const { width, height } = header;
  if (Math.max(width, height) > MAX_SIDE || width * height > MAX_PIXELS) {
    return refused('unsupported_dimensions');
  }

  // sharp copies no metadata unless asked: EXIF, GPS and ICC are dropped.
  const upright = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).autoOrient();
  const encoded =
    target === 'jpeg'
      ? upright
          .pipelineColourspace(workingSpace(header))
          .flatten({ background: encoding.background })
          .jpeg({ quality: encoding.quality })
      : upright.png();
  // Only the decoding is caught: a wrong option above is our bug, not a damaged image.
  const result = await encoded.toBuffer({ resolveWithObject: true }).catch(() => null);
  return result
    ? { ok: true, bytes: result.data, width: result.info.width, height: result.info.height }
    : refused('corrupted_image');
}

/**
 * One grey channel would take only the red part of the background, so RGB comes first. An 8-bit grey
 * image with a profile gets RGB from that profile; converted earlier, it would lose its brightness.
 */
const workingSpace = ({ space, icc }: Metadata): string =>
  space === 'b-w' && icc ? 'b-w' : 'srgb';

const refused = (code: ImageErrorCode): ConvertedImage => ({ ok: false, code });
