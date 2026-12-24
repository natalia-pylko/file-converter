import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';

import type { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import type { UsersSettings } from '../common/users-settings';
import { UserUpdateRateLimitedException } from './user-update.exceptions';
import { UserUpdateLimiter } from './user-update.limiter';

describe('UserUpdateLimiter', () => {
  const windows = { hit: jest.fn() };
  const limiter = new UserUpdateLimiter(
    windows as unknown as FixedWindowLimiter,
    { updateLimit: 30, updateWindowMs: 3_600_000 } as UsersSettings,
  );

  beforeEach(() => jest.resetAllMocks());

  it('counts per actor with the hourly window from settings', async () => {
    windows.hit.mockResolvedValue({ allowed: true });

    await limiter.hit('actor-1');

    expect(windows.hit).toHaveBeenCalledWith('users:update:actor-1', 30, 3_600_000);
  });

  it('over the limit: 429 with the seconds left', async () => {
    windows.hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 600 });

    const error = await limiter.hit('a').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UserUpdateRateLimitedException);
    expect((error as UserUpdateRateLimitedException).retryAfterSeconds).toBe(600);
  });

  it('a Redis failure passes through as 503', async () => {
    windows.hit.mockRejectedValue(new RedisUnavailableException(new Error('down')));

    await expect(limiter.hit('a')).rejects.toBeInstanceOf(RedisUnavailableException);
  });
});
