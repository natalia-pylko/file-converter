import { Injectable } from '@nestjs/common';

import { FixedWindowLimiter } from '../common/fixed-window.limiter';
import { EmailChangeMailLimitException } from './email-change.exceptions';

/** Course 1.6: at most 5 letters per user per hour, start and resend together. */
export const EMAIL_CHANGE_MAIL_LIMIT = 5;
export const EMAIL_CHANGE_MAIL_WINDOW_MS = 3_600_000;

@Injectable()
export class EmailChangeMailLimiter {
  constructor(private readonly limiter: FixedWindowLimiter) {}

  /** Counts one letter; over the limit → 429. Redis down → 503 (fail closed). */
  async hit(userId: string): Promise<void> {
    const result = await this.limiter.hit(
      `users:email-change:mail:${userId}`,
      EMAIL_CHANGE_MAIL_LIMIT,
      EMAIL_CHANGE_MAIL_WINDOW_MS,
    );
    if (!result.allowed) {
      throw new EmailChangeMailLimitException(result.retryAfterSeconds);
    }
  }
}
