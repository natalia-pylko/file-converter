import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  ThrottlerModule as NestThrottlerModule,
  ThrottlerGuard,
  ThrottlerOptions,
} from '@nestjs/throttler';

import { ConfigModule } from '@/core/config/config.module';
import { ConfigService } from '@/core/config/config.service';
import { Config } from '@/core/config/config.types';

import { skipUnlessUsed, ThrottlerName } from './use-throttler.decorator';

/** Opt-in limit: only routes marked with @UseThrottler(name). */
const namedLimit = (
  config: ConfigService,
  name: ThrottlerName,
  ttlKey: keyof Config,
  limitKey: keyof Config,
): ThrottlerOptions => ({
  name,
  ttl: Number(config.get(ttlKey)),
  limit: Number(config.get(limitKey)),
  skipIf: skipUnlessUsed(name),
});

@Module({
  imports: [
    NestThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        // Global limit: every route.
        {
          name: 'default',
          ttl: Number(config.get('THROTTLE_GLOBAL_TTL')),
          limit: Number(config.get('THROTTLE_GLOBAL_LIMIT')),
        },
        namedLimit(
          config,
          ThrottlerName.Register,
          'THROTTLE_REGISTER_TTL',
          'THROTTLE_REGISTER_LIMIT',
        ),
        namedLimit(config, ThrottlerName.Resend, 'THROTTLE_RESEND_TTL', 'THROTTLE_RESEND_LIMIT'),
        namedLimit(config, ThrottlerName.Confirm, 'THROTTLE_CONFIRM_TTL', 'THROTTLE_CONFIRM_LIMIT'),
      ],
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
  exports: [NestThrottlerModule],
})
export class ThrottlerModule {}
