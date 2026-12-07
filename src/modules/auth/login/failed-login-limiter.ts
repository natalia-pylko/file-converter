import { Injectable } from '@nestjs/common';

/** Course 1.6: at most 5 failed password checks per email + IP in 15 minutes. */
export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;

/** Above this many tracked pairs, expired ones are swept, so memory stays bounded. */
const SWEEP_THRESHOLD = 10_000;

interface Window {
  attempts: number;
  resetsAt: number;
}

/**
 * In process memory, like the throttler (a shared store is a later step).
 * An attempt is counted before the slow password check: 30 parallel requests must not
 * all pass `tryBegin` before the first failure is recorded.
 */
@Injectable()
export class FailedLoginLimiter {
  private readonly windows = new Map<string, Window>();

  /** Counts the attempt; returns seconds to wait if the limit is already reached, else null. */
  tryBegin(email: string, ip: string): number | null {
    const now = Date.now();
    const key = keyOf(email, ip);
    let window = this.windows.get(key);

    if (!window || window.resetsAt <= now) {
      this.sweepIfLarge(now);
      window = { attempts: 0, resetsAt: now + LOGIN_FAILURE_WINDOW_SECONDS * 1000 };
      this.windows.set(key, window);
    }
    if (window.attempts >= LOGIN_FAILURE_LIMIT) {
      return Math.ceil((window.resetsAt - now) / 1000);
    }
    window.attempts += 1;
    return null;
  }

  /** A correct password: the attempt was not a failure, the pair starts clean. */
  succeeded(email: string, ip: string): void {
    this.windows.delete(keyOf(email, ip));
  }

  private sweepIfLarge(now: number): void {
    if (this.windows.size < SWEEP_THRESHOLD) {
      return;
    }
    for (const [key, window] of this.windows) {
      if (window.resetsAt <= now) {
        this.windows.delete(key);
      }
    }
  }
}

// JSON keeps the pair unambiguous whatever characters the email contains.
const keyOf = (email: string, ip: string): string => JSON.stringify([email, ip]);
