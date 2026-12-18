import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { FixedWindowLimiter } from './common/fixed-window.limiter';
import { UsersSettings } from './common/users-settings';
import { User } from './user.entity';
import { UsersService } from './users.service';

/** A leaf: no feature module imports, so `auth`, `rbac` and the user routes can all depend on it. */
@Module({
  imports: [TypeOrmModule.forFeature([User])],
  providers: [UsersService, UsersSettings, FixedWindowLimiter],
  exports: [UsersService, UsersSettings, FixedWindowLimiter],
})
export class UsersModule {}
