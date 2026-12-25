import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';

import { ConfigService } from '@/core/config/config.service';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';
import { failClosed } from '@/core/redis/fail-closed';
import { REDIS_CLIENT } from '@/core/redis/redis.constants';

/** Course 1.6: at most 5 failed password checks per email + IP in 15 minutes. */
export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;

const WINDOW_MS = LOGIN_FAILURE_WINDOW_SECONDS * 1000;

// Count and add in one atomic step: otherwise parallel requests all see 4 and all pass.
const BEGIN_SCRIPT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  return redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2]
end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return false
`;

interface LimiterCommands {
  /** Oldest attempt time (ms) if the pair is blocked, else null. */
  loginFailureBegin(
    key: string,
    now: number,
    windowMs: number,
    limit: number,
    attemptId: string,
  ): Promise<string | null>;
}

export type LoginAttemptSlot = { attemptId: string } | { blockedForSeconds: number };

/** Sliding window in a Redis sorted set (score = attempt time), shared by every app instance. */
@Injectable()
export class FailedLoginLimiter {
  private readonly redis: Redis & LimiterCommands;
  private readonly emailRefs: KeyedHmac;

  constructor(@Inject(REDIS_CLIENT) redis: Redis, config: ConfigService) {
    redis.defineCommand('loginFailureBegin', { numberOfKeys: 1, lua: BEGIN_SCRIPT });
    this.redis = redis as Redis & LimiterCommands;
    this.emailRefs = new KeyedHmac(config.get('AUDIT_HMAC_KEY'));
  }

  async reserveAttempt(email: string, ip: string): Promise<LoginAttemptSlot> {
    const now = Date.now();
    const attemptId = `${now}:${randomUUID()}`;
    const oldest = await failClosed(() =>
      this.redis.loginFailureBegin(
        this.keyOf(email, ip),
        now,
        WINDOW_MS,
        LOGIN_FAILURE_LIMIT,
        attemptId,
      ),
    );

    if (oldest === null) {
      return { attemptId };
    }
    // A slot frees when the oldest attempt leaves the window.
    return { blockedForSeconds: Math.ceil((Number(oldest) + WINDOW_MS - now) / 1000) };
  }

  /** A correct password: the attempt was not a failure, the pair starts clean. */
  async clearFailures(email: string, ip: string): Promise<void> {
    await failClosed(() => this.redis.del(this.keyOf(email, ip)));
  }

  /** The request ended before a password check (e.g. DB down): only this attempt is given back. */
  async releaseAttempt(email: string, ip: string, attemptId: string): Promise<void> {
    await failClosed(() => this.redis.zrem(this.keyOf(email, ip), attemptId));
  }

  // No plain email in Redis: the same keyed ref as in the logs.
  private keyOf(email: string, ip: string): string {
    return `login-fail:${this.emailRefs.hash(email)}:${ip}`;
  }
}
