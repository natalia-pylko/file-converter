import { Body, Controller, Param, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { UserIdParamDto } from '@/core/validation/user-id-param.dto';
import { SafeProfileDto } from '../common/safe-profile.dto';
import { updateUserBodyPipe } from './dto/update-user-body';
import type { UpdateUserBody } from './dto/update-user.dto';
import { UserUpdateAccess } from './user-update.access';
import { ApiUpdateUserDocs } from './user-update.docs';
import { UserUpdateService } from './user-update.service';
import { UpdatedField } from './user-update.types';

/** Course 3.1.5. `users@update` (+ CSRF) by the guard; `update_any` and the limit by `UserUpdateAccess`. */
@ApiTags('users')
@Controller('users')
export class UserUpdateController {
  constructor(
    private readonly access: UserUpdateAccess,
    private readonly updates: UserUpdateService,
  ) {}

  @RequirePermission('users', 'update')
  @Patch(':userId')
  @ApiUpdateUserDocs()
  async update(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Body(updateUserBodyPipe) body: UpdateUserBody,
  ): Promise<SafeProfileDto> {
    const operation = 'UserUpdateController.update';
    const fields = (Object.keys(body) as UpdatedField[]).filter((key) => body[key] !== undefined);
    const kind = await this.access.checkAccess(actorUserId, userId, fields, operation);
    return this.updates.update(userId, body, { actorUserId, operation, kind });
  }
}
