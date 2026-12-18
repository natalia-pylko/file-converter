/** Course 3.1.5 §1.6: up to 5 attempts, 1 minute apart; orphans older than 1 hour. */
export const MAX_ATTEMPTS = 5;
export const RETRY_DELAY_MS = 60_000;
export const ORPHAN_AGE_MS = 60 * 60 * 1000;
/** Jobs per tick; the rest wait for the next one. */
export const CLAIM_BATCH = 20;

export const CLEANUP_INTERVAL_NAME = 'storage-cleanup';
export const ORPHAN_SCAN_INTERVAL_NAME = 'storage-orphan-scan';
