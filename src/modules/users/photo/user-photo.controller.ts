import { Controller, Param, Put, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';

import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { UserIdParamDto } from '../common/dto/user-id-param.dto';
import { SafeProfileDto } from '../common/safe-profile.dto';
import { UserUpdateAccess } from '../update/user-update.access';
import { readPhotoUpload } from './read-photo-upload';
import { ApiReplacePhotoDocs } from './user-photo.docs';
import { UserPhotoService } from './user-photo.service';

/** Course 3.1.5 §1.3.4–1.3.5. Same access as PATCH: `users@update`, `update_any` for someone else, one change budget. */
@ApiTags('users')
@Controller('users')
export class UserPhotoController {
  constructor(
    private readonly access: UserUpdateAccess,
    private readonly photos: UserPhotoService,
  ) {}

  @RequirePermission('users', 'update')
  @Put(':userId/photo')
  @ApiReplacePhotoDocs()
  async replace(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Req() request: FastifyRequest,
  ): Promise<SafeProfileDto> {
    const operation = 'UserPhotoController.replace';
    // Before the body is read: without the right the file is never parsed.
    const kind = await this.access.assert(actorUserId, userId, [], operation);
    return this.photos.replace(userId, () => readPhotoUpload(request), {
      actorUserId,
      operation,
      kind,
    });
  }
}
