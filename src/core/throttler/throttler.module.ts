import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  ThrottlerModule as NestThrottlerModule,
  ThrottlerGuard,
  ThrottlerOptions,
} from '@nestjs/throttler';
import Redis from 'ioredis';

import { ConfigModule } from '@/core/config/config.module';
import { ConfigService } from '@/core/config/config.service';
import { Config } from '@/core/config/config.types';
import { REDIS_CLIENT } from '@/core/redis/redis.constants';

import { FailClosedThrottlerStorage } from './fail-closed-throttler.storage';
import { GLOBAL_THROTTLER, skipUnlessUsed, ThrottlerName } from './use-throttler.decorator';

type ThrottleKey = Extract<keyof Config, `THROTTLE_${string}`>;

/** Opt-in limit: only routes marked with @UseThrottler(name). */
const namedLimit = (
  config: ConfigService,
  name: ThrottlerName,
  ttlKey: ThrottleKey,
  limitKey: ThrottleKey,
): ThrottlerOptions => ({
  name,
  ttl: config.get(ttlKey),
  limit: config.get(limitKey),
  skipIf: skipUnlessUsed(name),
});

@Module({
  imports: [
    NestThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService, REDIS_CLIENT],
      useFactory: (config: ConfigService, redis: Redis) => ({
        storage: new FailClosedThrottlerStorage(new ThrottlerStorageRedisService(redis)),
        throttlers: [
          // Global limit: every route.
          {
            name: GLOBAL_THROTTLER,
            ttl: config.get('THROTTLE_GLOBAL_TTL'),
            limit: config.get('THROTTLE_GLOBAL_LIMIT'),
          },
          namedLimit(
            config,
            ThrottlerName.Register,
            'THROTTLE_REGISTER_TTL',
            'THROTTLE_REGISTER_LIMIT',
          ),
          namedLimit(config, ThrottlerName.Resend, 'THROTTLE_RESEND_TTL', 'THROTTLE_RESEND_LIMIT'),
          namedLimit(
            config,
            ThrottlerName.Confirm,
            'THROTTLE_CONFIRM_TTL',
            'THROTTLE_CONFIRM_LIMIT',
          ),
          namedLimit(config, ThrottlerName.Login, 'THROTTLE_LOGIN_TTL', 'THROTTLE_LOGIN_LIMIT'),
          namedLimit(
            config,
            ThrottlerName.Refresh,
            'THROTTLE_REFRESH_TTL',
            'THROTTLE_REFRESH_LIMIT',
          ),
        ],
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
  exports: [NestThrottlerModule],
})
export class ThrottlerModule {}
