import type Redis from 'ioredis';

import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';

import { FixedWindowLimiter } from './fixed-window.limiter';

describe('FixedWindowLimiter', () => {
  const redis = { defineCommand: jest.fn(), fixedWindowHit: jest.fn() };
  let limiter: FixedWindowLimiter;

  beforeEach(() => {
    jest.clearAllMocks();
    limiter = new FixedWindowLimiter(redis as unknown as Redis);
  });

  it('registers one atomic Lua command', () => {
    expect(redis.defineCommand).toHaveBeenCalledWith(
      'fixedWindowHit',
      expect.objectContaining({ numberOfKeys: 1, lua: expect.stringContaining('INCR') as string }),
    );
  });

  it('counts under the given key and window', async () => {
    redis.fixedWindowHit.mockResolvedValue([1, 60_000]);

    await limiter.hit('some:key', 3, 60_000);

    expect(redis.fixedWindowHit).toHaveBeenCalledWith('some:key', 60_000);
  });

  it('the last hit inside the limit is allowed, the next one is not', async () => {
    redis.fixedWindowHit.mockResolvedValueOnce([3, 30_000]);
    await expect(limiter.hit('k', 3, 60_000)).resolves.toEqual({ allowed: true });

    redis.fixedWindowHit.mockResolvedValueOnce([4, 30_000]);
    await expect(limiter.hit('k', 3, 60_000)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 30,
    });
  });

  it('retry-after is the time left in the window, rounded up, at least one second', async () => {
    redis.fixedWindowHit.mockResolvedValueOnce([9, 12_001]);
    await expect(limiter.hit('k', 1, 60_000)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 13,
    });

    redis.fixedWindowHit.mockResolvedValueOnce([9, 0]);
    await expect(limiter.hit('k', 1, 60_000)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 1,
    });
  });

  it.each([[[undefined, 1000]], [[Number.NaN, 1000]], [[1, undefined]]])(
    'a malformed reply %j is 503, not "under the limit"',
    async (reply) => {
      redis.fixedWindowHit.mockResolvedValue(reply);

      await expect(limiter.hit('k', 1, 60_000)).rejects.toBeInstanceOf(RedisUnavailableException);
    },
  );

  it('a Redis failure is 503, the limit is never skipped', async () => {
    redis.fixedWindowHit.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(limiter.hit('k', 1, 60_000)).rejects.toBeInstanceOf(RedisUnavailableException);
  });
});
