import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import type { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';

import { HistoryRateLimitedException } from './history.exceptions';
import { HistoryLimiter } from './history.limiter';
import type { HistorySettings } from './history.settings';

describe('HistoryLimiter', () => {
  const windows = { hit: jest.fn() };
  const limiter = new HistoryLimiter(
    windows as unknown as FixedWindowLimiter,
    { windowMs: 60_000, limit: 60 } as HistorySettings,
  );

  beforeEach(() => windows.hit.mockReset());

  it('counts per user with the configured limit and window', async () => {
    windows.hit.mockResolvedValue({ allowed: true });
    await limiter.hit('u1');
    expect(windows.hit).toHaveBeenCalledWith('transformations:history:u1', 60, 60_000);
  });

  it('over the limit: 429 with the seconds to wait', async () => {
    windows.hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 17 });
    const error: unknown = await limiter.hit('u1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HistoryRateLimitedException);
    expect((error as HistoryRateLimitedException).retryAfterSeconds).toBe(17);
    expect((error as HistoryRateLimitedException).getResponse()).toMatchObject({
      statusCode: 429,
      code: 'too_many_history_requests',
    });
  });

  it('does not let anybody through while Redis is down', async () => {
    windows.hit.mockRejectedValue(new RedisUnavailableException());
    await expect(limiter.hit('u1')).rejects.toBeInstanceOf(RedisUnavailableException);
  });
});
