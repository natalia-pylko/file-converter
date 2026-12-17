import { Injectable } from '@nestjs/common';

/** Course 1.6: at most 5 failed password checks per email + IP in 15 minutes. */
export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;

const WINDOW_MS = LOGIN_FAILURE_WINDOW_SECONDS * 1000;
const SWEEP_INTERVAL_MS = 60_000;
export const MAX_TRACKED_PAIRS = 50_000;

/**
 * Sliding window in process memory, like the throttler (a shared store is a later step).
 * An attempt is reserved before the slow password check, so parallel requests cannot all pass.
 */
@Injectable()
export class FailedLoginLimiter {
  /** Attempt times (ms) per pair, oldest first. */
  private readonly attempts = new Map<string, number[]>();
  private lastSweep = Date.now();

  /** Reserves an attempt; returns seconds to wait if 5 are already in the window, else null. */
  tryBegin(email: string, ip: string): number | null {
    const now = Date.now();
    this.sweepIfDue(now);
    const key = keyOf(email, ip);
    const times = this.recent(key, now);

    if (times.length >= LOGIN_FAILURE_LIMIT) {
      // A slot frees when the oldest attempt leaves the window.
      return Math.ceil((times[0] + WINDOW_MS - now) / 1000);
    }
    if (!this.attempts.has(key) && !this.makeRoom(now)) {
      // Every tracked pair is blocked (a mass attack): refuse new pairs rather than unblock one.
      return LOGIN_FAILURE_WINDOW_SECONDS;
    }
    times.push(now);
    this.attempts.set(key, times);
    return null;
  }

  /** A correct password: the attempt was not a failure, the pair starts clean. */
  succeeded(email: string, ip: string): void {
    this.attempts.delete(keyOf(email, ip));
  }

  /** The request ended before a password check (e.g. DB down): the reserved attempt does not count. */
  release(email: string, ip: string): void {
    const key = keyOf(email, ip);
    const times = this.attempts.get(key);
    times?.pop();
    if (times?.length === 0) {
      this.attempts.delete(key);
    }
  }

  /** Bounded memory: evicts the oldest pair that is not blocked, so a flood of pairs never lifts a block. */
  private makeRoom(now: number): boolean {
    if (this.attempts.size < MAX_TRACKED_PAIRS) {
      return true;
    }
    for (const key of this.attempts.keys()) {
      if (this.recent(key, now).length < LOGIN_FAILURE_LIMIT) {
        this.attempts.delete(key);
        return true;
      }
    }
    return false;
  }

  private recent(key: string, now: number): number[] {
    return (this.attempts.get(key) ?? []).filter((time) => time > now - WINDOW_MS);
  }

  private sweepIfDue(now: number): void {
    if (now - this.lastSweep < SWEEP_INTERVAL_MS) {
      return;
    }
    this.lastSweep = now;
    for (const [key, times] of this.attempts) {
      if (times[times.length - 1] <= now - WINDOW_MS) {
        this.attempts.delete(key);
      }
    }
  }
}

// JSON keeps the pair unambiguous whatever characters the email contains.
const keyOf = (email: string, ip: string): string => JSON.stringify([email, ip]);
