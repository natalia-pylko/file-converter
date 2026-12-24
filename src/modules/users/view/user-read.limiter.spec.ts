import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';

import type { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import type { UsersSettings } from '../common/users-settings';
import { UserReadLimiter } from './user-read.limiter';
import { UserReadRateLimitedException } from './user-view.exceptions';

describe('UserReadLimiter', () => {
  const windows = { hit: jest.fn() };
  const settings = { readWindowMs: 60_000, readOwnLimit: 3, readForeignLimit: 1 };
  const limiter = new UserReadLimiter(
    windows as unknown as FixedWindowLimiter,
    settings as unknown as UsersSettings,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    windows.hit.mockResolvedValue({ allowed: true });
  });

  it('counts per actor and kind, with the limit and window from settings', async () => {
    await limiter.hit('actor-1', 'own');
    await limiter.hit('actor-1', 'foreign');

    expect(windows.hit).toHaveBeenNthCalledWith(1, 'users:read:own:actor-1', 3, 60_000);
    expect(windows.hit).toHaveBeenNthCalledWith(2, 'users:read:foreign:actor-1', 1, 60_000);
  });

  it('over the limit: 429 with the seconds left', async () => {
    windows.hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 13 });

    const error = await limiter.hit('a', 'own').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UserReadRateLimitedException);
    expect((error as UserReadRateLimitedException).retryAfterSeconds).toBe(13);
  });

  it('a Redis failure passes through as 503', async () => {
    windows.hit.mockRejectedValue(new RedisUnavailableException(new Error('down')));

    await expect(limiter.hit('a', 'own')).rejects.toBeInstanceOf(RedisUnavailableException);
  });
});
