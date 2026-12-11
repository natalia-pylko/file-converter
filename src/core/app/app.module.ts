import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';

import { AccessModule } from '@/core/access/access.module';
import { ConfigModule } from '@/core/config/config.module';
import { DatabaseModule } from '@/core/database/database.module';
import { HealthModule } from '@/core/health/health.module';
import { CsrfGuard } from '@/core/http/csrf.guard';
import { HttpExceptionFilter } from '@/core/http/http-exception.filter';
import { RedisModule } from '@/core/redis/redis.module';
import { ThrottlerModule } from '@/core/throttler/throttler.module';

// Application modules
import { AuthModule } from '@/modules/auth/auth.module';
import { UsersModule } from '@/modules/users/users.module';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    RedisModule,
    HealthModule,
    AccessModule,
    ThrottlerModule,
    // Application modules
    UsersModule,
    AuthModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_GUARD, useClass: CsrfGuard },
  ],
})
export class AppModule {}
