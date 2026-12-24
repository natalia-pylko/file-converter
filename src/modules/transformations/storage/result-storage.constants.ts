/** A row that waits longer for the storage becomes `error`. */
export const PENDING_TIMEOUT_MS = 15 * 60_000;

export const SAVE_BATCH = 20;
export const EXPIRE_BATCH = 100;

export const STORAGE_WORKER_INTERVAL_NAME = 'transformation-result-storage';
export const STORAGE_WORKER_FIRST_RUN_NAME = 'transformation-result-storage-first';
export const STORAGE_WORKER_FIRST_RUN_DELAY_MS = 10_000;
