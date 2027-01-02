/** Course 3.1.6 §1.3.5: up to 5 attempts, 1 minute apart. */
export const MAX_ATTEMPTS = 5;
export const RETRY_DELAY_MS = 60_000;
/** Jobs per tick, claimed one at a time so that each gets a full lease. */
export const MAX_JOBS_PER_TICK = 20;
/** Docker kills the container 10 s after SIGTERM; a job left behind returns when its lease expires. */
export const SHUTDOWN_WAIT_MS = 8_000;

export const DELETION_INTERVAL_NAME = 'user-deletion';
