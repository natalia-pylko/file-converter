import { Logger } from '@nestjs/common';
import Redis from 'ioredis';

import { ConfigService } from '@/core/config/config.service';
import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';

import { FailedLoginLimiter, LOGIN_FAILURE_WINDOW_SECONDS } from './failed-login-limiter';

// The Lua script itself runs against real Redis in test/e2e/auth/login/failed-login-limiter.e2e-spec.ts.
describe('FailedLoginLimiter', () => {
  const now = new Date('2026-12-09T10:00:00Z').getTime();
  const email = 'user@example.com';
  const ip = '10.0.0.1';

  const redis = {
    defineCommand: jest.fn(),
    loginFailureBegin: jest.fn(),
    del: jest.fn(),
    zrem: jest.fn(),
  };
  const config = { get: () => 'audit-hmac-key-of-at-least-32-bytes!!' };
  let limiter: FailedLoginLimiter;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    limiter = new FailedLoginLimiter(redis as unknown as Redis, config as unknown as ConfigService);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('reserves an attempt with a unique id when the pair is not blocked', async () => {
    redis.loginFailureBegin.mockResolvedValue(null);

    const first = await limiter.reserveAttempt(email, ip);
    const second = await limiter.reserveAttempt(email, ip);

    const { attemptId } = first as { attemptId: string };
    expect(attemptId.startsWith(`${now}:`)).toBe(true);
    expect(second).not.toEqual(first);
    const [key, ...args] = redis.loginFailureBegin.mock.calls[0] as [string, ...unknown[]];
    expect(args).toEqual([now, LOGIN_FAILURE_WINDOW_SECONDS * 1000, 5, attemptId]);
    expect(key).toMatch(/^login-fail:[0-9a-f]{64}:10\.0\.0\.1$/);
    expect(key).not.toContain(email);
  });

  it('blocked: waits until the oldest attempt leaves the window, rounded up', async () => {
    // Oldest attempt 1.5 s after "15 minutes ago": 1.5 s left -> 2 s.
    const oldest = now - LOGIN_FAILURE_WINDOW_SECONDS * 1000 + 1500;
    redis.loginFailureBegin.mockResolvedValue(String(oldest));

    await expect(limiter.reserveAttempt(email, ip)).resolves.toEqual({ blockedForSeconds: 2 });
  });

  it('success deletes the pair, releaseAttempt removes only the given attempt', async () => {
    await limiter.clearFailures(email, ip);
    await limiter.releaseAttempt(email, ip, 'attempt-1');

    const [key] = redis.del.mock.calls[0] as [string];
    expect(redis.zrem).toHaveBeenCalledWith(key, 'attempt-1');
  });

  it('Redis errors become 503', async () => {
    const down = new Error('Connection is closed.');
    redis.loginFailureBegin.mockRejectedValue(down);
    redis.del.mockRejectedValue(down);
    redis.zrem.mockRejectedValue(down);

    await expect(limiter.reserveAttempt(email, ip)).rejects.toBeInstanceOf(
      RedisUnavailableException,
    );
    await expect(limiter.clearFailures(email, ip)).rejects.toBeInstanceOf(
      RedisUnavailableException,
    );
    await expect(limiter.releaseAttempt(email, ip, 'a')).rejects.toBeInstanceOf(
      RedisUnavailableException,
    );
  });
});
