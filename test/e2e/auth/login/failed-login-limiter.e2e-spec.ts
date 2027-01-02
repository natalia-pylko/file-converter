import { Test } from '@nestjs/testing';
import Redis from 'ioredis';

import { ConfigModule } from '@/core/config/config.module';
import { REDIS_CLIENT } from '@/core/redis/redis.constants';
import { RedisModule } from '@/core/redis/redis.module';
import {
  FailedLoginLimiter,
  LOGIN_FAILURE_LIMIT,
  LOGIN_FAILURE_WINDOW_SECONDS,
  LoginAttemptSlot,
} from '@/modules/auth/login/failed-login-limiter';

const MINUTE = 60_000;

// Real Redis: the Lua script and its atomicity cannot be checked with a mock.
describe('FailedLoginLimiter in Redis (integration)', () => {
  const email = 'user@example.com';
  const ip = '10.0.0.1';
  let limiter: FailedLoginLimiter;
  let redis: Redis;
  let close: () => Promise<void>;

  const attempt = async (times: number, e = email, i = ip): Promise<string[]> => {
    const ids: string[] = [];
    for (let n = 0; n < times; n++) {
      const slot = await limiter.reserveAttempt(e, i);
      expect(slot).toHaveProperty('attemptId');
      ids.push((slot as { attemptId: string }).attemptId);
    }
    return ids;
  };
  const advance = (ms: number) => jest.setSystemTime(Date.now() + ms);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, RedisModule],
      providers: [FailedLoginLimiter],
    }).compile();
    await moduleRef.init();
    limiter = moduleRef.get(FailedLoginLimiter);
    redis = moduleRef.get(REDIS_CLIENT);
    close = () => moduleRef.close();
  });

  beforeEach(() => {
    // Only Date is faked: ioredis needs real timers for its sockets.
    jest.useFakeTimers({
      now: new Date('2026-12-09T10:00:00Z'),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
  });

  afterEach(() => jest.useRealTimers());

  afterAll(async () => {
    await close();
  });

  it('allows 5 attempts, then blocks until the oldest one leaves the 15-minute window', async () => {
    await attempt(LOGIN_FAILURE_LIMIT);

    await expect(limiter.reserveAttempt(email, ip)).resolves.toEqual({
      blockedForSeconds: LOGIN_FAILURE_WINDOW_SECONDS,
    });
    advance(MINUTE);
    await expect(limiter.reserveAttempt(email, ip)).resolves.toEqual({
      blockedForSeconds: LOGIN_FAILURE_WINDOW_SECONDS - 60,
    });
  });

  it('sliding window: no burst of 5 more right after the first attempt expires', async () => {
    await attempt(1);
    advance(14 * MINUTE + 58_000);
    await attempt(LOGIN_FAILURE_LIMIT - 1);
    advance(2_000);

    // Only the first attempt left the window: one slot, not five.
    await attempt(1);
    await expect(limiter.reserveAttempt(email, ip)).resolves.toEqual({
      blockedForSeconds: LOGIN_FAILURE_WINDOW_SECONDS - 2,
    });
  });

  it('a blocked attempt is not counted and does not extend the block', async () => {
    await attempt(LOGIN_FAILURE_LIMIT);
    advance((LOGIN_FAILURE_WINDOW_SECONDS - 1) * 1000);
    await expect(limiter.reserveAttempt(email, ip)).resolves.toEqual({ blockedForSeconds: 1 });

    advance(1000);
    await attempt(LOGIN_FAILURE_LIMIT);
  });

  it('counts the pair: another IP or another email is not blocked', async () => {
    await attempt(LOGIN_FAILURE_LIMIT);

    await attempt(1, email, '10.0.0.2');
    await attempt(1, 'other@example.com', ip);
  });

  it('a success clears the pair', async () => {
    await attempt(LOGIN_FAILURE_LIMIT - 1);
    await limiter.clearFailures(email, ip);

    await attempt(LOGIN_FAILURE_LIMIT);
  });

  it('releaseAttempt gives back only its own attempt', async () => {
    const [first] = await attempt(LOGIN_FAILURE_LIMIT);
    await limiter.releaseAttempt(email, ip, first);

    await attempt(1);
    await expect(limiter.reserveAttempt(email, ip)).resolves.toHaveProperty('blockedForSeconds');
    // A second release of the same id frees nothing.
    await limiter.releaseAttempt(email, ip, first);
    await expect(limiter.reserveAttempt(email, ip)).resolves.toHaveProperty('blockedForSeconds');
  });

  it('parallel attempts: exactly 5 get a slot (count and add are atomic)', async () => {
    const slots: LoginAttemptSlot[] = await Promise.all(
      Array.from({ length: 10 }, () => limiter.reserveAttempt(email, ip)),
    );

    expect(slots.filter((slot) => 'attemptId' in slot)).toHaveLength(LOGIN_FAILURE_LIMIT);
  });

  it('the key expires with the window and holds no plain email', async () => {
    await attempt(1);

    const keys = await redis.keys('login-fail:*');
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain(email);
    const ttl = await redis.pttl(keys[0]);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(LOGIN_FAILURE_WINDOW_SECONDS * 1000);
  });
});
