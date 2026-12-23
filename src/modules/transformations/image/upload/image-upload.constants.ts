import type { ImageSource } from '../image-format.types';

export const OPTIONS_FIELD = 'options';
/** Bytes; the longest valid JSON of options is far shorter. */
export const MAX_OPTIONS_BYTES = 1024;

export const FORMAT_BY_EXTENSION: ReadonlyMap<string, ImageSource> = new Map([
  ['.png', 'png'],
  ['.jpg', 'jpeg'],
  ['.jpeg', 'jpeg'],
  ['.svg', 'svg'],
]);

/** Browsers know these types, so nothing generic is accepted. */
export const MIME_TYPES: Readonly<Record<ImageSource, readonly string[]>> = {
  png: ['image/png'],
  jpeg: ['image/jpeg'],
  svg: ['image/svg+xml'],
};
