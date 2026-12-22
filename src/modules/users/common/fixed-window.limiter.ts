import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';

import { failClosed } from '@/core/redis/fail-closed';
import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import { REDIS_CLIENT } from '@/core/redis/redis.constants';

import { FixedWindowHit } from './fixed-window.types';

// Count and set the window in one atomic step: parallel requests must not all see the same count.
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if count == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }
`;

interface LimiterCommands {
  fixedWindowHit(key: string, windowMs: number): Promise<[number, number]>;
}

/** Per-key fixed window in Redis, shared by every app instance. The caller picks key, limit and window. */
@Injectable()
export class FixedWindowLimiter {
  private readonly redis: Redis & LimiterCommands;

  constructor(@Inject(REDIS_CLIENT) redis: Redis) {
    redis.defineCommand('fixedWindowHit', { numberOfKeys: 1, lua: HIT_SCRIPT });
    this.redis = redis as Redis & LimiterCommands;
  }

  /** Counts one hit. Redis down → 503 (a limit is never skipped). */
  async hit(key: string, limit: number, windowMs: number): Promise<FixedWindowHit> {
    const [count, ttlMs] = await failClosed(() => this.redis.fixedWindowHit(key, windowMs));
    // A malformed reply must not read as "under the limit": fail closed like any Redis fault.
    if (!Number.isFinite(count) || !Number.isFinite(ttlMs)) {
      throw new RedisUnavailableException(
        new Error('Unexpected reply of the fixed-window limiter'),
      );
    }
    if (count > limit) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)) };
    }
    return { allowed: true };
  }
}
