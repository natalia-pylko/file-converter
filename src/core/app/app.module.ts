import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';

import { AccessModule } from '@/core/access/access.module';
import { BackgroundModule } from '@/core/background/background.module';
import { ConfigModule } from '@/core/config/config.module';
import { DatabaseModule } from '@/core/database/database.module';
import { ErasureModule } from '@/core/erasure/erasure.module';
import { HealthModule } from '@/core/health/health.module';
import { HttpExceptionFilter } from '@/core/http/errors/http-exception.filter';
import { RedisModule } from '@/core/redis/redis.module';
import { TelemetryModule } from '@/core/telemetry/telemetry.module';
import { ThrottlerModule } from '@/core/throttler/throttler.module';
import { ThrottlerGuard } from '@nestjs/throttler';

// Application modules
import { AuthModule } from '@/modules/auth/auth.module';
import { AuthorizationGuard } from '@/modules/authorization/authorization.guard';
import { AuthorizationModule } from '@/modules/authorization/authorization.module';
import { ChallengeRetentionModule } from '@/modules/challenge-retention/challenge-retention.module';
import { RbacModule } from '@/modules/rbac/rbac.module';
import { TransformationHistoryModule } from '@/modules/transformations/history/transformation-history.module';
import { ImageTransformationsModule } from '@/modules/transformations/image/image-transformations.module';
import { TextTransformationsModule } from '@/modules/transformations/text/text-transformations.module';
import { TransformationsModule } from '@/modules/transformations/transformations.module';
import { UsersModule } from '@/modules/users/users.module';
import { UserDeletionModule } from '@/modules/users/deletion/user-deletion.module';
import { EmailChangeModule } from '@/modules/users/email-change/email-change.module';
import { UserListModule } from '@/modules/users/list/user-list.module';
import { UserPhotoModule } from '@/modules/users/photo/user-photo.module';
import { UserUpdateModule } from '@/modules/users/update/user-update.module';
import { UserViewModule } from '@/modules/users/view/user-view.module';

@Module({
  imports: [
    ConfigModule,
    ScheduleModule.forRoot(),
    BackgroundModule,
    DatabaseModule,
    RedisModule,
    TelemetryModule,
    HealthModule.register({ imports: [RbacModule] }),
    AccessModule,
    ErasureModule,
    ThrottlerModule,
    // Application modules
    UsersModule,
    UserViewModule,
    UserListModule,
    UserUpdateModule,
    UserPhotoModule,
    EmailChangeModule,
    UserDeletionModule,
    TransformationsModule,
    TextTransformationsModule,
    ImageTransformationsModule,
    TransformationHistoryModule,
    AuthModule,
    AuthorizationModule,
    RbacModule,
    ChallengeRetentionModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    // Global guards run in this order: the rate limit first, so a flood never reaches the DB.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AuthorizationGuard },
  ],
})
export class AppModule {}
