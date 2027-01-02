import type { ImageErrorCode } from '../converter.types';
import type { IMAGE_SOURCES, IMAGE_TARGETS } from './image-format.constants';

export type ImageSource = (typeof IMAGE_SOURCES)[number];
export type ImageTarget = (typeof IMAGE_TARGETS)[number];

/** Options of an image conversion, checked by `parseImageOptions` for the pair of formats. */
// A type, not an interface: it must fit the shared `Record<string, unknown>` of options.
export type ImageOptions = {
  quality?: number;
  background?: string;
  /** Sides of the result; only for SVG, which has no pixels of its own. */
  width?: number;
  height?: number;
};

/** `quality` and `background` are used only for JPEG, `width` and `height` only for SVG. */
export interface ImageEncoding {
  quality: number;
  background: string;
  /** Requested sides of an SVG result. */
  width?: number;
  height?: number;
}

export type ConvertedImage =
  | { ok: true; bytes: Buffer; width: number; height: number }
  | { ok: false; code: ImageErrorCode };
