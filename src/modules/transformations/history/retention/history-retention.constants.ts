/** Rows per DELETE: a short lock and a small WAL burst each time. */
export const RETENTION_BATCH = 500;
/** Per run; the rest waits for the next tick. */
export const MAX_BATCHES_PER_TICK = 20;

export const RETENTION_INTERVAL_NAME = 'transformation-history-retention';
/** A full run is 20 batches with file deletion: longer than the default hung limit. */
export const RETENTION_HUNG_AFTER_MS = 15 * 60_000;
/** An instance restarted more often than the interval would otherwise never clean up. */
export const RETENTION_FIRST_RUN_DELAY_MS = 10_000;
