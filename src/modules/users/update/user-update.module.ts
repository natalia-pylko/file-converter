import { Module } from '@nestjs/common';

import { AuthModule } from '@/modules/auth/auth.module';
import { AuthorizationModule } from '@/modules/authorization/authorization.module';
import { RbacModule } from '@/modules/rbac/rbac.module';

import { TargetAccessCheck } from '../common/target-access.check';
import { UserPermissionCheck } from '../common/user-permission.check';
import { EmailChangeModule } from '../email-change/email-change.module';
import { UsersModule } from '../users.module';
import { UserUpdateAccess } from './user-update.access';
import { UserUpdateAudit } from './user-update.audit';
import { UserUpdateController } from './user-update.controller';
import { UserUpdateLimiter } from './user-update.limiter';
import { UserUpdateService } from './user-update.service';

/** On top of `UsersModule`, like `UserViewModule`: needs auth and email change (challenges) and RBAC (block invariant). */
@Module({
  imports: [UsersModule, AuthorizationModule, RbacModule, AuthModule, EmailChangeModule],
  controllers: [UserUpdateController],
  providers: [
    UserUpdateService,
    UserUpdateAccess,
    UserUpdateLimiter,
    UserUpdateAudit,
    UserPermissionCheck,
    TargetAccessCheck,
  ],
  // The photo routes share PATCH's access order and change budget.
  exports: [UserUpdateAccess],
})
export class UserUpdateModule {}
