import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { LetterLimiter } from './common/challenge/letter-limiter';
import { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import { LocalPhotoStorage } from './common/local-photo-storage';
import { PhotoStorage } from './common/photo-storage';
import { UsersSettings } from './common/users-settings';
import { User } from './user.entity';
import { UsersService } from './users.service';

/** A leaf: no feature module imports, so `auth`, `rbac` and the user routes can all depend on it. */
@Module({
  imports: [TypeOrmModule.forFeature([User])],
  providers: [
    UsersService,
    UsersSettings,
    FixedWindowLimiter,
    LetterLimiter,
    // One instance for reading, uploading and the cleanup worker.
    { provide: PhotoStorage, useClass: LocalPhotoStorage },
  ],
  exports: [UsersService, UsersSettings, FixedWindowLimiter, LetterLimiter, PhotoStorage],
})
export class UsersModule {}
