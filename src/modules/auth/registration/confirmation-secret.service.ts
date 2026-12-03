import { createHmac, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/** HMAC, not argon2: deterministic so a link can be looked up; the key stops brute-forcing 10^6 codes. */
@Injectable()
export class ConfirmationSecretService {
  private readonly key: string;

  constructor(config: ConfigService) {
    this.key = config.get('CONFIRMATION_HMAC_SECRET');
  }

  /** 64 hex chars. */
  hash(secret: string): string {
    return createHmac('sha256', this.key).update(secret).digest('hex');
  }

  /** Constant-time comparison: response time does not tell how many leading chars matched. */
  matches(secret: string, storedHash: string): boolean {
    const actual = Buffer.from(this.hash(secret), 'hex');
    const expected = Buffer.from(storedHash, 'hex');
    // timingSafeEqual throws on different lengths; a malformed stored hash is just "no match".
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
}
