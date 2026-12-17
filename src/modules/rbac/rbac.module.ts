import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PolicyReadiness } from '@/core/health/policy-readiness';
// File import only: RbacModule provides the contract, it never imports AuthorizationModule.
import { AuthorizationPolicy } from '@/modules/authorization/authorization-policy';
import { User } from '@/modules/users/user.entity';

import { GrantAction } from './entities/grant-action.entity';
import { Grant } from './entities/grant.entity';
import { PermissionAction } from './entities/permission-action.entity';
import { Permission } from './entities/permission.entity';
import { RbacPolicyState } from './entities/rbac-policy-state.entity';
import { Role } from './entities/role.entity';
import { UserRole } from './entities/user-role.entity';
import { PolicyChangeRunner } from './admin/policy-change.runner';
import { RbacAdminAuditInterceptor } from './admin/rbac-admin-audit.interceptor';
import { RbacGrantsController } from './admin/rbac-grants.controller';
import { RbacGrantsService } from './admin/rbac-grants.service';
import { RbacPermissionsController } from './admin/rbac-permissions.controller';
import { RbacPermissionsService } from './admin/rbac-permissions.service';
import { RbacUserRolesController } from './admin/rbac-user-roles.controller';
import { RbacUserRolesService } from './admin/rbac-user-roles.service';
import { RbacRolesController } from './admin/rbac-roles.controller';
import { RbacRolesService } from './admin/rbac-roles.service';
import { DefaultRoleAssigner } from './default-role.assigner';
import { RbacAudit } from './rbac-audit';
import { RbacAuthorizationPolicy } from './rbac-authorization.policy';
import { RbacBootstrap } from './rbac-bootstrap';
import { RbacPolicyRepository } from './rbac-policy.repository';
import { RbacSettings } from './rbac-settings';
import { RbacSnapshotStore } from './rbac-snapshot.store';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Role,
      Permission,
      PermissionAction,
      Grant,
      GrantAction,
      UserRole,
      RbacPolicyState,
      User,
    ]),
  ],
  controllers: [
    RbacRolesController,
    RbacPermissionsController,
    RbacGrantsController,
    RbacUserRolesController,
  ],
  providers: [
    RbacAudit,
    PolicyChangeRunner,
    RbacAdminAuditInterceptor,
    RbacRolesService,
    RbacPermissionsService,
    RbacGrantsService,
    RbacUserRolesService,
    RbacPolicyRepository,
    RbacSnapshotStore,
    RbacSettings,
    RbacBootstrap,
    DefaultRoleAssigner,
    { provide: AuthorizationPolicy, useClass: RbacAuthorizationPolicy },
    { provide: PolicyReadiness, useExisting: RbacSnapshotStore },
  ],
  exports: [
    AuthorizationPolicy,
    RbacSnapshotStore,
    RbacPolicyRepository,
    DefaultRoleAssigner,
    PolicyReadiness,
  ],
})
export class RbacModule {}
