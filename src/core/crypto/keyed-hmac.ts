import { createHmac, timingSafeEqual } from 'node:crypto';

/** HMAC-SHA256 with a server key: deterministic (can be looked up), not reversible without the key. */
export class KeyedHmac {
  constructor(private readonly key: string) {}

  /** 64 hex chars. */
  hash(value: string): string {
    return createHmac('sha256', this.key).update(value).digest('hex');
  }

  /** Constant-time comparison: response time does not tell how many leading chars matched. */
  matches(value: string, storedHash: string): boolean {
    const actual = Buffer.from(this.hash(value), 'hex');
    const expected = Buffer.from(storedHash, 'hex');
    // timingSafeEqual throws on different lengths; a malformed stored hash is just "no match".
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
}
