import { Inject, Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import Redis from 'ioredis';

import { REDIS_CLIENT } from '@/core/redis/redis.constants';

@Injectable()
export class RedisHealthIndicator {
  constructor(
    private readonly indicator: HealthIndicatorService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async pingCheck<const Key extends string>(key: Key) {
    const session = this.indicator.check(key);
    try {
      await this.redis.ping();
      return session.up();
    } catch {
      return session.down();
    }
  }
}
