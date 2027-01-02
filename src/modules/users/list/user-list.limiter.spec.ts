import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';

import type { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import { UserListRateLimitedException } from './user-list.exceptions';
import { UserListLimiter } from './user-list.limiter';
import type { UserListSettings } from './user-list.settings';

describe('UserListLimiter', () => {
  const windows = { hit: jest.fn() };
  const limiter = new UserListLimiter(
    windows as unknown as FixedWindowLimiter,
    { windowMs: 60_000, limit: 60 } as UserListSettings,
  );

  beforeEach(() => windows.hit.mockReset());

  it('counts per user with the configured limit and window', async () => {
    windows.hit.mockResolvedValue({ allowed: true });
    await limiter.hit('u1');
    expect(windows.hit).toHaveBeenCalledWith('users:list:u1', 60, 60_000);
  });

  it('over the limit: 429 with the seconds to wait', async () => {
    windows.hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 17 });
    const error: unknown = await limiter.hit('u1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UserListRateLimitedException);
    expect((error as UserListRateLimitedException).retryAfterSeconds).toBe(17);
    expect((error as UserListRateLimitedException).getResponse()).toMatchObject({
      statusCode: 429,
      code: 'too_many_user_lists',
    });
  });

  it('does not let anybody through while Redis is down', async () => {
    windows.hit.mockRejectedValue(new RedisUnavailableException());
    await expect(limiter.hit('u1')).rejects.toBeInstanceOf(RedisUnavailableException);
  });
});
