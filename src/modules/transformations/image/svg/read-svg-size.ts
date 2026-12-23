import { PX_PER_UNIT } from './svg.constants';
import type { DeclaredSize, SvgSize } from './svg.types';

/** A number glued to its unit, as SVG writes a length. */
const LENGTH = /^\s*(\d*\.?\d+)([a-z]*)\s*$/i;

/** Decision §3: absolute units at 96 per inch; a side the file cannot fix (`%`, `em`) is absent. */
export function readSvgSize(attributes: ReadonlyMap<string, string>): DeclaredSize {
  const width = toPx(attributes.get('width'));
  const height = toPx(attributes.get('height'));
  const viewBox = toViewBox(attributes.get('viewBox'));
  return { intrinsic: intrinsicOf(width, height, viewBox), viewBox };
}

function intrinsicOf(
  width: number | null,
  height: number | null,
  box: SvgSize | null,
): SvgSize | null {
  if (width !== null && height !== null) return { width, height };
  if (!box) return null;
  if (width !== null) return { width, height: (width * box.height) / box.width };
  if (height !== null) return { width: (height * box.width) / box.height, height };
  return box;
}

function toPx(value: string | undefined): number | null {
  const match = value === undefined ? null : LENGTH.exec(value);
  const factor = match ? PX_PER_UNIT[match[2].toLowerCase()] : undefined;
  const px = match && factor !== undefined ? Number(match[1]) * factor : 0;
  return px > 0 ? px : null;
}

function toViewBox(value: string | undefined): SvgSize | null {
  const parts =
    value
      ?.trim()
      .split(/[\s,]+/)
      .map(Number) ?? [];
  if (parts.length !== 4 || !parts.every(Number.isFinite)) return null;
  const [, , width, height] = parts;
  return width > 0 && height > 0 ? { width, height } : null;
}
