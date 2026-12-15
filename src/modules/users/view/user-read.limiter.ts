import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';

import { failClosed } from '@/core/redis/fail-closed';
import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import { REDIS_CLIENT } from '@/core/redis/redis.constants';

import { UsersSettings } from '../common/users-settings';
import { UserReadRateLimitedException } from './user-view.exceptions';

export type UserReadKind = 'own' | 'foreign';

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
  userReadHit(key: string, windowMs: number): Promise<[number, number]>;
}

/** Per-actor fixed window in Redis, shared by every app instance. Own and foreign reads count apart. */
@Injectable()
export class UserReadLimiter {
  private readonly redis: Redis & LimiterCommands;

  constructor(
    @Inject(REDIS_CLIENT) redis: Redis,
    private readonly settings: UsersSettings,
  ) {
    redis.defineCommand('userReadHit', { numberOfKeys: 1, lua: HIT_SCRIPT });
    this.redis = redis as Redis & LimiterCommands;
  }

  /** Counts one read; over the limit → 429. Redis down → 503 (a limit is never skipped). */
  async hit(actorId: string, kind: UserReadKind): Promise<void> {
    const limit = kind === 'own' ? this.settings.readOwnLimit : this.settings.readForeignLimit;
    const [count, ttlMs] = await failClosed(() =>
      this.redis.userReadHit(`users:read:${kind}:${actorId}`, this.settings.readWindowMs),
    );
    // A malformed reply must not read as "under the limit": fail closed like any Redis fault.
    if (!Number.isFinite(count) || !Number.isFinite(ttlMs)) {
      throw new RedisUnavailableException(new Error('Unexpected reply of the read limiter'));
    }
    if (count > limit) {
      throw new UserReadRateLimitedException(Math.max(1, Math.ceil(ttlMs / 1000)));
    }
  }
}
