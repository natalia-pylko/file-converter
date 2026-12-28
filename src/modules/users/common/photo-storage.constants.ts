/** Lies in the root of the photo volume; without it the folder is treated as not mounted. */
export const PHOTO_STORAGE_MARKER = '.photo-storage';
/** A write that never finished: `<key>.tmp-<16 hex>`. */
export const UNFINISHED_PHOTO = /^[0-9a-f]{32}\.tmp-[0-9a-f]{16}$/;
/** A write in progress; never a key (the orphan scan skips it). */
export const PHOTO_TEMP_MARK = '.tmp-';
/** Object name prefix of photos in the shared S3 bucket. */
export const PHOTO_KEY_PREFIX = 'photos/';
/** Keys per page of the orphan scan: one insert per page. */
export const ORPHAN_PAGE_SIZE = 1000;
