import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule as NestThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';

import { ConfigModule } from '@/core/config/config.module';
import { ConfigService } from '@/core/config/config.service';

import { skipUnlessUsed, ThrottlerName } from './use-throttler.decorator';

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
        // Opt-in limits: only routes marked with @UseThrottler(name).
        {
          name: ThrottlerName.Register,
          ttl: Number(config.get('THROTTLE_REGISTER_TTL')),
          limit: Number(config.get('THROTTLE_REGISTER_LIMIT')),
          skipIf: skipUnlessUsed(ThrottlerName.Register),
        },
      ],
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
  exports: [NestThrottlerModule],
})
export class ThrottlerModule {}
