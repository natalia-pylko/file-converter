/** Course 3.1.5 §1.3.4 limits of an uploaded photo. */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MIN_SIDE = 64;
export const MAX_SIDE = 4096;
/** Checked from the header before decoding: a small file must not expand into gigabytes. */
export const MAX_INPUT_PIXELS = MAX_SIDE * MAX_SIDE;
/** The stored photo fits this square; smaller images are not enlarged. */
export const FRAME_SIDE = 1024;
export const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
export const WEBP_QUALITY = 82;

export const SUPPORTED_MIME = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
} as const;
