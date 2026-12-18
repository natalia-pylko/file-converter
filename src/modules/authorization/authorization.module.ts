import { Module } from '@nestjs/common';

import { CsrfCheck } from '@/core/http/csrf/csrf-check';
import { AuthModule } from '@/modules/auth/auth.module';
import { RbacModule } from '@/modules/rbac/rbac.module';

import { AuthorizationAudit } from './authorization-audit';
import { AuthorizationGuard } from './authorization.guard';
import { OwnershipCheck } from './ownership.check';
import { PermissionCheck } from './permission-check';

@Module({
  // RbacModule provides AuthorizationPolicy.
  imports: [AuthModule, RbacModule],
  providers: [AuthorizationGuard, AuthorizationAudit, CsrfCheck, OwnershipCheck, PermissionCheck],
  // AppModule registers the guard as APP_GUARD (useExisting) right after ThrottlerGuard.
  exports: [AuthorizationGuard, OwnershipCheck, PermissionCheck, AuthorizationAudit],
})
export class AuthorizationModule {}
