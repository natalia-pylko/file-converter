import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { DefaultRoleReadiness } from '@/core/health/checks/default-role-readiness';
import { PolicyReadiness } from '@/core/health/checks/policy-readiness';
// File import only: RbacModule provides the contract, it never imports AuthorizationModule.
import { AuthorizationPolicy } from '@/core/access/authorization-policy';
import { UsersModule } from '@/modules/users/users.module';

import { GrantAction } from './entities/grant-action.entity';
import { Grant } from './entities/grant.entity';
import { PermissionAction } from './entities/permission-action.entity';
import { Permission } from './entities/permission.entity';
import { RbacPolicyState } from './entities/rbac-policy-state.entity';
import { Role } from './entities/role.entity';
import { UserRole } from './entities/user-role.entity';
import { PolicyChangeRunner } from './admin/common/policy-change.runner';
import { RbacAdminAuditInterceptor } from './admin/common/rbac-admin-audit.interceptor';
import { RbacGrantsController } from './admin/grants/rbac-grants.controller';
import { RbacGrantsService } from './admin/grants/rbac-grants.service';
import { RbacPermissionsController } from './admin/permissions/rbac-permissions.controller';
import { RbacPermissionsService } from './admin/permissions/rbac-permissions.service';
import { RbacUserRolesController } from './admin/user-roles/rbac-user-roles.controller';
import { RbacUserRolesService } from './admin/user-roles/rbac-user-roles.service';
import { RbacRolesController } from './admin/roles/rbac-roles.controller';
import { RbacRolesService } from './admin/roles/rbac-roles.service';
import { DefaultRoleCheck } from './bootstrap/default-role.check';
import { DefaultRoleAssigner } from './bootstrap/default-role.assigner';
import { RbacAudit } from './rbac-audit';
import { RbacAuthorizationPolicy } from './policy/rbac-authorization.policy';
import { RbacBootstrap } from './bootstrap/rbac-bootstrap';
import { RbacPolicyRepository } from './policy/rbac-policy.repository';
import { UserAccessRevoker } from './policy/user-access.revoker';
import { RbacSettings } from './rbac-settings';
import { RbacSnapshotStore } from './policy/rbac-snapshot.store';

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
    ]),
    UsersModule,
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
    UserAccessRevoker,
    { provide: AuthorizationPolicy, useClass: RbacAuthorizationPolicy },
    { provide: PolicyReadiness, useExisting: RbacSnapshotStore },
    { provide: DefaultRoleReadiness, useClass: DefaultRoleCheck },
  ],
  exports: [
    AuthorizationPolicy,
    // Blocking a user goes through the same lock and last-manager check as RBAC admin writes.
    PolicyChangeRunner,
    RbacSnapshotStore,
    RbacPolicyRepository,
    DefaultRoleAssigner,
    PolicyReadiness,
    DefaultRoleReadiness,
    UserAccessRevoker,
  ],
})
export class RbacModule {}
