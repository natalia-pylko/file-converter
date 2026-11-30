import { createHmac, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/**
 * Turns a code or token into what is stored in the DB: HMAC-SHA256 with a server key.
 * Deterministic on purpose (unlike argon2 with its random salt): a magic link is looked up by it.
 * Without the key a stolen hash cannot be checked against the 10^6 possible codes.
 */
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
