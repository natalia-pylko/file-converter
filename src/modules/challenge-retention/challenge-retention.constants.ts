/** Rows per DELETE: a short lock and a small WAL burst each time. */
export const CHALLENGE_RETENTION_BATCH = 500;
/** Per table and run; the rest waits for the next run. */
export const CHALLENGE_RETENTION_MAX_BATCHES = 20;
export const CHALLENGE_RETENTION_TASK = 'challenge-retention';
/** An instance restarted more often than the daily interval would otherwise never clean up. */
export const CHALLENGE_RETENTION_FIRST_RUN_DELAY_MS = 30_000;
