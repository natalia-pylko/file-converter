import { HealthIndicatorService } from '@nestjs/terminus';
import Redis from 'ioredis';

import { RedisHealthIndicator } from './redis.health';

describe('RedisHealthIndicator', () => {
  const redis = { ping: jest.fn() };
  const indicator = new RedisHealthIndicator(
    new HealthIndicatorService(),
    redis as unknown as Redis,
  );

  it('is up when Redis answers PING', async () => {
    redis.ping.mockResolvedValue('PONG');

    await expect(indicator.pingCheck('redis')).resolves.toEqual({ redis: { status: 'up' } });
  });

  it('is down when PING fails', async () => {
    redis.ping.mockRejectedValue(new Error('Connection is closed.'));

    await expect(indicator.pingCheck('redis')).resolves.toEqual({ redis: { status: 'down' } });
  });
});
