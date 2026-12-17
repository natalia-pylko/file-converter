import Redis from 'ioredis';

// Limit counters now outlive an app instance: every test starts with none, as with in-memory storage.
const url = process.env.REDIS_URL ?? '';
if (new URL(url).pathname !== '/1') {
  // FLUSHDB on the dev DB would wipe local data: refuse anything but the test DB.
  throw new Error(`e2e must use Redis DB 1, got ${url}`);
}
const redis = new Redis(url, { lazyConnect: true });

beforeEach(async () => {
  await redis.flushdb();
});

afterAll(async () => {
  await redis.quit();
});
