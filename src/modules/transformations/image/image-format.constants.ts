import type { ImageTarget } from './image-format.types';

export const IMAGE_SOURCES = ['png', 'jpeg', 'svg'] as const;
export const IMAGE_TARGETS = ['png', 'jpeg'] as const;

/** What the client gets for each target format. */
export const IMAGE_OUTPUTS: Readonly<
  Record<ImageTarget, { contentType: string; extension: string }>
> = {
  png: { contentType: 'image/png', extension: 'png' },
  jpeg: { contentType: 'image/jpeg', extension: 'jpeg' },
};

/** Course 4.2.2 §1.3: limits of the result; checked from the header, before any pixel is decoded. */
export const MAX_SIDE = 4096;
export const MAX_PIXELS = 16_777_216;

export const DEFAULT_QUALITY = 85;
/** JPEG has no alpha: transparent pixels take this color. */
export const DEFAULT_BACKGROUND = '#ffffff';

/** Bytes read in the app before a process starts: the signature and the chunks of a usual PNG header. */
export const PRECHECK_BYTES = 64 * 1024;
