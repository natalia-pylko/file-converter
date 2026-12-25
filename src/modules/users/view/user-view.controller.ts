import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';

import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { SafeProfileDto } from '../common/safe-profile.dto';
import { UserIdParamDto } from '@/core/validation/user-id-param.dto';
import { UserReadAccess } from './user-read.access';
import { ApiGetPhotoDocs, ApiGetProfileDocs } from './user-view.docs';
import { UserViewService } from './user-view.service';

/** Course 2.1.4. `users@read` is checked by the guard; own or foreign, `read_any` and the limits by `UserReadAccess`. */
@ApiTags('users')
@Controller('users')
export class UserViewController {
  constructor(
    private readonly access: UserReadAccess,
    private readonly view: UserViewService,
  ) {}

  @RequirePermission('users', 'read')
  @Get(':userId')
  @ApiGetProfileDocs()
  async getProfile(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
  ): Promise<SafeProfileDto> {
    const operation = 'UserViewController.getProfile';
    const kind = await this.access.checkAccess(actorUserId, userId, operation);
    return this.view.getProfile(userId, { actorUserId, operation, kind });
  }

  @RequirePermission('users', 'read')
  @Get(':userId/photo')
  @ApiGetPhotoDocs()
  async getPhoto(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StreamableFile> {
    const operation = 'UserViewController.getPhoto';
    const kind = await this.access.checkAccess(actorUserId, userId, operation);
    const stream = await this.view.openPhoto(userId, { actorUserId, operation, kind });
    // Set only now: an error answer above must not carry image headers.
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, max-age=300');
    return new StreamableFile(stream, { type: 'image/webp' });
  }
}
