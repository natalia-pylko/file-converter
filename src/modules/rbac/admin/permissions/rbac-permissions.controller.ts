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

import { PermissionBodyDto } from './dto/permission-body.dto';
import { PermissionDto } from './dto/permission.dto';
import { RbacAdminAuditInterceptor } from '../common/rbac-admin-audit.interceptor';
import { ADMIN_RBAC_PATH } from '../common/rbac-admin.constants';
import { RbacEntity } from '../common/rbac-entity.decorator';
import {
  ApiCreatePermissionDocs,
  ApiDeletePermissionDocs,
  ApiListPermissionsDocs,
  ApiReplacePermissionDocs,
} from './rbac-permissions.docs';
import { RbacPermissionsService } from './rbac-permissions.service';

@ApiTags('admin-rbac')
@RbacEntity('permission')
@UseInterceptors(RbacAdminAuditInterceptor)
@Controller(`${ADMIN_RBAC_PATH}/permissions`)
export class RbacPermissionsController {
  constructor(private readonly permissions: RbacPermissionsService) {}

  @RequirePermission('rbac', 'manage')
  @Get()
  @ApiListPermissionsDocs()
  list(): Promise<PermissionDto[]> {
    return this.permissions.list();
  }

  @RequirePermission('rbac', 'manage')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatePermissionDocs()
  create(@Body() body: PermissionBodyDto): Promise<PermissionDto> {
    return this.permissions.create(body);
  }

  @RequirePermission('rbac', 'manage')
  @Put(':permissionId')
  @ApiReplacePermissionDocs()
  replace(
    @Param('permissionId', ParseUUIDPipe) permissionId: string,
    @Body() body: PermissionBodyDto,
  ): Promise<PermissionDto> {
    return this.permissions.replace(permissionId, body);
  }

  @RequirePermission('rbac', 'manage')
  @Delete(':permissionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiDeletePermissionDocs()
  remove(@Param('permissionId', ParseUUIDPipe) permissionId: string): Promise<void> {
    return this.permissions.remove(permissionId);
  }
}
