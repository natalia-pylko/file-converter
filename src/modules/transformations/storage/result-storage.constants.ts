/** A row that waits longer for the storage becomes `error`. */
export const PENDING_TIMEOUT_MS = 15 * 60_000;

export const SAVE_BATCH = 20;
/** Then the storage itself is down, not one file: the run stops. */
export const MAX_SAVE_RETRIES = 3;
/** Far longer than a conversion: a younger copy may still get its row. */
export const ABANDONED_COPY_AFTER_MS = 3_600_000;
export const ABANDONED_SWEEP_INTERVAL_MS = 3_600_000;
export const EXPIRE_BATCH = 100;

/** A file in the root of the storage folder: without it the volume is not mounted. */
export const STORAGE_MARKER = '.result-storage';

export const STORAGE_WORKER_INTERVAL_NAME = 'transformation-result-storage';
export const STORAGE_WORKER_FIRST_RUN_DELAY_MS = 10_000;

/** Object key prefix of results in the S3 bucket. */
export const RESULT_KEY_PREFIX = 'results/';
