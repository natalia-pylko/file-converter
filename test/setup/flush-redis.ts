import Redis from 'ioredis';

// Limit counters now outlive an app instance: every test starts with none, as with in-memory storage.
const url = process.env.REDIS_URL ?? '';
if (!/^\/([1-9]|1[0-5])$/.test(new URL(url).pathname)) {
  // FLUSHDB on the dev DB 0 would wipe local data: refuse anything but a worker's test DB.
  throw new Error(`e2e must use Redis DB 1..15, got ${url}`);
}
const redis = new Redis(url, { lazyConnect: true });

beforeEach(async () => {
  await redis.flushdb();
});

afterAll(async () => {
  await redis.quit();
});
