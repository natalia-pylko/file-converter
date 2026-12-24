import { Injectable } from '@nestjs/common';

import { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import type { FixedWindowHit } from '@/core/throttler/fixed-window.types';

/** At most 5 letters per user per hour in one flow, start and resend together. */
export const LETTER_LIMIT = 5;
export const LETTER_WINDOW_MS = 3_600_000;

@Injectable()
export class LetterLimiter {
  constructor(private readonly limiter: FixedWindowLimiter) {}

  /** Counts one letter; the caller picks the 429. Redis down → 503 (fail closed). */
  hit(scope: string, userId: string): Promise<FixedWindowHit> {
    return this.limiter.hit(`users:${scope}:mail:${userId}`, LETTER_LIMIT, LETTER_WINDOW_MS);
  }
}
