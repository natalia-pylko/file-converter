import { Logger } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';

import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';

import { FailClosedThrottlerStorage } from './fail-closed-throttler.storage';

describe('FailClosedThrottlerStorage', () => {
  const record = { totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 };
  const inner = { increment: jest.fn() };
  const storage = new FailClosedThrottlerStorage(inner as ThrottlerStorage);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  it('passes the call through and returns the record as is', async () => {
    inner.increment.mockResolvedValue(record);

    await expect(storage.increment('key', 60000, 10, 60000, 'default')).resolves.toBe(record);
    expect(inner.increment).toHaveBeenCalledWith('key', 60000, 10, 60000, 'default');
  });

  it('answers 503 when the store fails', async () => {
    inner.increment.mockRejectedValue(new Error('Connection is closed.'));

    await expect(storage.increment('key', 60000, 10, 60000, 'default')).rejects.toBeInstanceOf(
      RedisUnavailableException,
    );
  });
});
