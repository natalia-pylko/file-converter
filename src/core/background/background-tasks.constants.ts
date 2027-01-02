/** Docker kills the container 10 s after SIGTERM; unfinished work is picked up again later. */
export const SHUTDOWN_WAIT_MS = 8_000;
export const HUNG_AFTER_MS = 5 * 60_000;
