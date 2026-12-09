import { connectRedis } from '@/core/redis/redis.client';

describe('Redis at startup (e2e)', () => {
  it('a Redis that is not there fails the connect, so the app does not start', async () => {
    // Port 1: nothing listens there; the real ioredis, not a fake.
    await expect(connectRedis('redis://127.0.0.1:1')).rejects.toThrow();
  });
});
