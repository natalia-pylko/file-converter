import { Body, Controller, Get, Param, ParseUUIDPipe, Put, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { UserRolesBodyDto } from './dto/user-roles-body.dto';
import { UserRolesDto } from './dto/user-roles.dto';
import { RbacAdminAuditInterceptor } from '../common/rbac-admin-audit.interceptor';
import { ADMIN_RBAC_PATH } from '../common/rbac-admin.constants';
import { RbacEntity } from '../common/rbac-entity.decorator';
import { ApiGetUserRolesDocs, ApiReplaceUserRolesDocs } from './rbac-user-roles.docs';
import { RbacUserRolesService } from './rbac-user-roles.service';

@ApiTags('admin-rbac')
@RbacEntity('user_roles')
@UseInterceptors(RbacAdminAuditInterceptor)
@Controller(`${ADMIN_RBAC_PATH}/users/:userId/roles`)
export class RbacUserRolesController {
  constructor(private readonly userRoles: RbacUserRolesService) {}

  @RequirePermission('rbac', 'manage')
  @Get()
  @ApiGetUserRolesDocs()
  get(@Param('userId', ParseUUIDPipe) userId: string): Promise<UserRolesDto> {
    return this.userRoles.get(userId);
  }

  @RequirePermission('rbac', 'manage')
  @Put()
  @ApiReplaceUserRolesDocs()
  replace(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: UserRolesBodyDto,
  ): Promise<UserRolesDto> {
    return this.userRoles.replace(userId, body.roleIds);
  }
}
