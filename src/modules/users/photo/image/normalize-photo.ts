import sharp from 'sharp';

import { detectImageFormat } from '@/core/image/detect-image-format';
import { isAnimatedPng } from '@/core/image/is-animated-png';

import { InvalidPhotoException, UnsupportedPhotoTypeException } from '../user-photo.exceptions';
import {
  FRAME_SIDE,
  MAX_INPUT_PIXELS,
  MAX_OUTPUT_BYTES,
  MAX_SIDE,
  MIN_SIDE,
  SUPPORTED_MIME,
  WEBP_QUALITY,
} from './photo-image.constants';

/**
 * Course 3.1.5 §1.3.4: declared MIME, signature and decoder agree → one still frame within the
 * size limits → EXIF orientation applied → fit into 1024x1024 → a new WebP without metadata.
 */
export async function normalizePhoto(bytes: Buffer, declaredMime: string): Promise<Buffer> {
  const format = detectImageFormat(bytes);
  if (!format || SUPPORTED_MIME[format] !== declaredMime) {
    throw new UnsupportedPhotoTypeException();
  }
  if (format === 'png' && isAnimatedPng(bytes)) {
    throw new InvalidPhotoException('animated');
  }

  // Header only, before any pixel is decoded: the pixel limit stops a decompression bomb.
  const options = { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' } as const;
  const meta = await sharp(bytes, options)
    .metadata()
    .catch((error: unknown) => {
      throw new InvalidPhotoException('corrupt', error);
    });
  if (meta.format !== format) {
    throw new UnsupportedPhotoTypeException();
  }
  if ((meta.pages ?? 1) > 1) {
    throw new InvalidPhotoException('animated');
  }
  const { width = 0, height = 0 } = meta;
  if (Math.min(width, height) < MIN_SIDE || Math.max(width, height) > MAX_SIDE) {
    throw new InvalidPhotoException('dimensions');
  }

  // sharp copies no metadata unless `withMetadata`/`keepMetadata` is called: EXIF, GPS and ICC are dropped.
  const output = await sharp(bytes, options)
    .rotate()
    .resize(FRAME_SIDE, FRAME_SIDE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer()
    .catch((error: unknown) => {
      throw new InvalidPhotoException('corrupt', error);
    });
  if (output.length > MAX_OUTPUT_BYTES) {
    throw new InvalidPhotoException('output_too_large');
  }
  return output;
}
