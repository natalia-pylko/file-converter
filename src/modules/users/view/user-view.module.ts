import { Module } from '@nestjs/common';

import { AuthorizationModule } from '@/modules/authorization/authorization.module';

import { LocalPhotoStorage } from '../common/local-photo-storage';
import { PhotoStorage } from '../common/photo-storage';
import { UserPermissionCheck } from '../common/user-permission.check';
import { UsersModule } from '../users.module';
import { UserReadAccess } from './user-read.access';
import { UserReadLimiter } from './user-read.limiter';
import { UserViewController } from './user-view.controller';
import { UserViewService } from './user-view.service';
import { UsersAudit } from './users-audit';

/**
 * Own module on top of `UsersModule`: the routes need the authorization policy, and `AuthModule`
 * and `RbacModule` already depend on `UsersModule`, so the routes cannot live inside it.
 */
@Module({
  imports: [UsersModule, AuthorizationModule],
  controllers: [UserViewController],
  providers: [
    UserViewService,
    UserReadAccess,
    UserReadLimiter,
    UsersAudit,
    UserPermissionCheck,
    { provide: PhotoStorage, useClass: LocalPhotoStorage },
  ],
})
export class UserViewModule {}
