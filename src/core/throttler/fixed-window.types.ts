/** Outcome of one counted hit: inside the limit, or over it with the seconds left in the window. */
export type FixedWindowHit = { allowed: true } | { allowed: false; retryAfterSeconds: number };
