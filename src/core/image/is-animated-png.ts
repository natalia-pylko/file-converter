import { PNG_SIGNATURE } from './detect-image-format';

/**
 * APNG keeps its animation in an `acTL` chunk before the first `IDAT`; libvips reads only the first
 * frame and does not report it, so the chunks are walked here.
 */
export function isAnimatedPng(bytes: Buffer): boolean {
  let offset = PNG_SIGNATURE.length;
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    // length + type + data + CRC
    offset += 12 + length;
  }
  return false;
}
