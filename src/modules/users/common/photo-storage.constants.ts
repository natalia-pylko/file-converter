/** Lies in the root of the photo volume; without it the folder is treated as not mounted. */
export const PHOTO_STORAGE_MARKER = '.photo-storage';
/** A write that never finished: `<key>.tmp-<16 hex>`. */
export const UNFINISHED_PHOTO = /^[0-9a-f]{32}\.tmp-[0-9a-f]{16}$/;
