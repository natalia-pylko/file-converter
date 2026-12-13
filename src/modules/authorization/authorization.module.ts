import { Module } from '@nestjs/common';

import { CsrfCheck } from '@/core/http/csrf-check';
import { AuthModule } from '@/modules/auth/auth.module';

import { AuthorizationAudit } from './authorization-audit';
import { AuthorizationPolicy } from './authorization-policy';
import { AuthorizationGuard } from './authorization.guard';
import { NotConfiguredAuthorizationPolicy } from './not-configured-authorization-policy';

@Module({
  imports: [AuthModule],
  providers: [
    AuthorizationGuard,
    AuthorizationAudit,
    CsrfCheck,
    { provide: AuthorizationPolicy, useClass: NotConfiguredAuthorizationPolicy },
  ],
  // AppModule registers it as APP_GUARD (useExisting) right after ThrottlerGuard.
  exports: [AuthorizationGuard],
})
export class AuthorizationModule {}
