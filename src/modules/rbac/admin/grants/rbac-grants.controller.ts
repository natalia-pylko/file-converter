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

import { GrantBodyDto } from './dto/grant-body.dto';
import { GrantDto } from './dto/grant.dto';
import { RbacAdminAuditInterceptor } from '../common/rbac-admin-audit.interceptor';
import { ADMIN_RBAC_PATH } from '../common/rbac-admin.constants';
import { RbacEntity } from '../common/rbac-entity.decorator';
import {
  ApiCreateGrantDocs,
  ApiDeleteGrantDocs,
  ApiListGrantsDocs,
  ApiReplaceGrantDocs,
} from './rbac-grants.docs';
import { RbacGrantsService } from './rbac-grants.service';

@ApiTags('admin-rbac')
@RbacEntity('grant')
@UseInterceptors(RbacAdminAuditInterceptor)
@Controller(`${ADMIN_RBAC_PATH}/grants`)
export class RbacGrantsController {
  constructor(private readonly grants: RbacGrantsService) {}

  @RequirePermission('rbac', 'manage')
  @Get()
  @ApiListGrantsDocs()
  list(): Promise<GrantDto[]> {
    return this.grants.list();
  }

  @RequirePermission('rbac', 'manage')
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreateGrantDocs()
  create(@Body() body: GrantBodyDto): Promise<GrantDto> {
    return this.grants.create(body);
  }

  @RequirePermission('rbac', 'manage')
  @Put(':grantId')
  @ApiReplaceGrantDocs()
  replace(
    @Param('grantId', ParseUUIDPipe) grantId: string,
    @Body() body: GrantBodyDto,
  ): Promise<GrantDto> {
    return this.grants.replace(grantId, body);
  }

  @RequirePermission('rbac', 'manage')
  @Delete(':grantId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiDeleteGrantDocs()
  remove(@Param('grantId', ParseUUIDPipe) grantId: string): Promise<void> {
    return this.grants.remove(grantId);
  }
}
