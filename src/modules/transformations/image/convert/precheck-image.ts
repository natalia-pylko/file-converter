import { open } from 'node:fs/promises';

import { detectImageFormat } from '@/core/image/detect-image-format';
import { isAnimatedPng } from '@/core/image/is-animated-png';

import type { ConversionErrorCode } from '../../converter.types';
import { PRECHECK_BYTES } from '../image-format.constants';
import type { ImageSource } from '../image-format.types';

/**
 * Cheap checks in the app, before a process slot is taken: the signature, and an APNG chunk within the
 * first bytes. The process repeats both on the whole file: `acTL` may lie further.
 */
export async function precheckImage(
  inputPath: string,
  source: ImageSource,
): Promise<ConversionErrorCode | null> {
  let head: Buffer;
  try {
    head = await readHead(inputPath);
  } catch {
    return 'temp_area_unavailable';
  }
  if (detectImageFormat(head) !== source) {
    return 'content_mismatch';
  }
  return source === 'png' && isAnimatedPng(head) ? 'animated_image' : null;
}

async function readHead(path: string): Promise<Buffer> {
  const file = await open(path, 'r');
  try {
    const { buffer, bytesRead } = await file.read(
      Buffer.alloc(PRECHECK_BYTES),
      0,
      PRECHECK_BYTES,
      0,
    );
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}
