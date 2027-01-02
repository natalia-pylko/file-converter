/** Rows per DELETE: a short lock and a small WAL burst each time. */
export const RETENTION_BATCH = 500;
/** Per run; the rest waits for the next tick. */
export const MAX_BATCHES_PER_TICK = 20;

export const RETENTION_INTERVAL_NAME = 'transformation-history-retention';
