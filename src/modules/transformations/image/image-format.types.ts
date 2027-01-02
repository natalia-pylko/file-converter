import type { ImageErrorCode } from '../converter.types';
import type { IMAGE_SOURCES, IMAGE_TARGETS } from './image-format.constants';

export type ImageSource = (typeof IMAGE_SOURCES)[number];
export type ImageTarget = (typeof IMAGE_TARGETS)[number];

/** Both are used only for JPEG. */
export interface ImageEncoding {
  quality: number;
  background: string;
}

export type ConvertedImage =
  | { ok: true; bytes: Buffer; width: number; height: number }
  | { ok: false; code: ImageErrorCode };
