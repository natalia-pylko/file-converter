import { MAX_PIXELS, MAX_SIDE } from '../image-format.constants';
import { DEFAULT_SVG_SIDE } from './svg.constants';
import type { RequestedSize, SvgSize } from './svg.types';

/**
 * Course 4.2.2 §1.3.2: the requested sides, one of them by the intrinsic ratio, else the intrinsic size,
 * else 1024×1024. Null: over 4096 per side or 16 777 216 pixels.
 */
export function resolveSvgSize(
  requested: RequestedSize,
  intrinsic: SvgSize | null,
): SvgSize | null {
  const ratio = intrinsic ? intrinsic.width / intrinsic.height : 1;
  const { width, height } = requested;
  const size =
    width !== undefined && height !== undefined
      ? { width, height }
      : width !== undefined
        ? { width, height: width / ratio }
        : height !== undefined
          ? { width: height * ratio, height }
          : (intrinsic ?? { width: DEFAULT_SVG_SIDE, height: DEFAULT_SVG_SIDE });
  const rounded = { width: toPixels(size.width), height: toPixels(size.height) };
  const fits =
    Math.max(rounded.width, rounded.height) <= MAX_SIDE &&
    rounded.width * rounded.height <= MAX_PIXELS;
  return fits ? rounded : null;
}

const toPixels = (side: number): number => Math.max(1, Math.round(side));
