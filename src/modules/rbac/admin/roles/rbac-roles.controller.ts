import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { RoleBodyDto } from './dto/role-body.dto';
import { RoleDto } from './dto/role.dto';
import { RbacAdminAuditInterceptor } from '../common/rbac-admin-audit.interceptor';
import { ADMIN_RBAC_PATH } from '../common/rbac-admin.constants';
import { RbacEntity } from '../common/rbac-entity.decorator';
import {
  ApiCreateRoleDocs,
  ApiDeleteRoleDocs,
  ApiListRolesDocs,
  ApiReplaceRoleDocs,
} from './rbac-roles.docs';
import { RbacRolesService } from './rbac-roles.service';

@ApiTags('admin-rbac')
@RbacEntity('role')
@UseInterceptors(RbacAdminAuditInterceptor)
@Controller(`${ADMIN_RBAC_PATH}/roles`)
export class RbacRolesController {
  constructor(private readonly roles: RbacRolesService) {}

  @RequirePermission('rbac', 'manage')
  @Get()
  @ApiListRolesDocs()
  list(): Promise<RoleDto[]> {
    return this.roles.list();
  }

  @RequirePermission('rbac', 'manage')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreateRoleDocs()
  create(@Body() body: RoleBodyDto): Promise<RoleDto> {
    return this.roles.create(body);
  }

  @RequirePermission('rbac', 'manage')
  @Put(':roleId')
  @ApiReplaceRoleDocs()
  replace(
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() body: RoleBodyDto,
  ): Promise<RoleDto> {
    return this.roles.replace(roleId, body);
  }

  @RequirePermission('rbac', 'manage')
  @Delete(':roleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiDeleteRoleDocs()
  remove(@Param('roleId', ParseUUIDPipe) roleId: string): Promise<void> {
    return this.roles.remove(roleId);
  }
}
