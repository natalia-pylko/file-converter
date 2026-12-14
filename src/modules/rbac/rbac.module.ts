import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

// File import only: RbacModule provides the contract, it never imports AuthorizationModule.
import { AuthorizationPolicy } from '@/modules/authorization/authorization-policy';

import { GrantAction } from './entities/grant-action.entity';
import { Grant } from './entities/grant.entity';
import { PermissionAction } from './entities/permission-action.entity';
import { Permission } from './entities/permission.entity';
import { RbacPolicyState } from './entities/rbac-policy-state.entity';
import { Role } from './entities/role.entity';
import { UserRole } from './entities/user-role.entity';
import { RbacAudit } from './rbac-audit';
import { RbacAuthorizationPolicy } from './rbac-authorization.policy';
import { RbacPolicyRepository } from './rbac-policy.repository';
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
    ]),
  ],
  providers: [
    RbacAudit,
    RbacPolicyRepository,
    RbacSnapshotStore,
    { provide: AuthorizationPolicy, useClass: RbacAuthorizationPolicy },
  ],
  exports: [AuthorizationPolicy, RbacSnapshotStore, RbacPolicyRepository],
})
export class RbacModule {}
