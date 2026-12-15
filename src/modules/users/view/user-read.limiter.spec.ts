import type Redis from 'ioredis';

import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';

import type { UsersSettings } from '../common/users-settings';
import { UserReadLimiter } from './user-read.limiter';
import { UserReadRateLimitedException } from './user-view.exceptions';

describe('UserReadLimiter', () => {
  const redis = { defineCommand: jest.fn(), userReadHit: jest.fn() };
  const settings = { readWindowMs: 60_000, readOwnLimit: 3, readForeignLimit: 1 };
  let limiter: UserReadLimiter;

  beforeEach(() => {
    jest.clearAllMocks();
    limiter = new UserReadLimiter(redis as unknown as Redis, settings as unknown as UsersSettings);
  });

  it('registers one atomic Lua command', () => {
    expect(redis.defineCommand).toHaveBeenCalledWith(
      'userReadHit',
      expect.objectContaining({ numberOfKeys: 1, lua: expect.stringContaining('INCR') as string }),
    );
  });

  it('counts per actor and kind, with the window from settings', async () => {
    redis.userReadHit.mockResolvedValue([1, 60_000]);

    await limiter.hit('actor-1', 'own');
    await limiter.hit('actor-1', 'foreign');

    expect(redis.userReadHit).toHaveBeenNthCalledWith(1, 'users:read:own:actor-1', 60_000);
    expect(redis.userReadHit).toHaveBeenNthCalledWith(2, 'users:read:foreign:actor-1', 60_000);
  });

  it('the last read inside the limit passes, the next one is 429', async () => {
    redis.userReadHit.mockResolvedValueOnce([3, 30_000]);
    await expect(limiter.hit('a', 'own')).resolves.toBeUndefined();

    redis.userReadHit.mockResolvedValueOnce([4, 30_000]);
    await expect(limiter.hit('a', 'own')).rejects.toBeInstanceOf(UserReadRateLimitedException);
  });

  it('foreign reads have their own, lower limit', async () => {
    redis.userReadHit.mockResolvedValueOnce([1, 60_000]);
    await expect(limiter.hit('a', 'foreign')).resolves.toBeUndefined();

    redis.userReadHit.mockResolvedValueOnce([2, 60_000]);
    await expect(limiter.hit('a', 'foreign')).rejects.toBeInstanceOf(UserReadRateLimitedException);
  });

  it('Retry-After is the time left in the window, rounded up, at least one second', async () => {
    redis.userReadHit.mockResolvedValueOnce([9, 12_001]);
    const slow = await limiter.hit('a', 'own').catch((e: unknown) => e);
    expect((slow as UserReadRateLimitedException).retryAfterSeconds).toBe(13);

    redis.userReadHit.mockResolvedValueOnce([9, 0]);
    const edge = await limiter.hit('a', 'own').catch((e: unknown) => e);
    expect((edge as UserReadRateLimitedException).retryAfterSeconds).toBe(1);
  });

  it.each([[[undefined, 1000]], [[Number.NaN, 1000]], [[1, undefined]]])(
    'a malformed reply %j is 503, not "under the limit"',
    async (reply) => {
      redis.userReadHit.mockResolvedValue(reply);

      await expect(limiter.hit('a', 'own')).rejects.toBeInstanceOf(RedisUnavailableException);
    },
  );

  it('a Redis failure is 503, the limit is never skipped', async () => {
    redis.userReadHit.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(limiter.hit('a', 'own')).rejects.toBeInstanceOf(RedisUnavailableException);
  });
});
