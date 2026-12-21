import { Controller, Delete, Headers, HttpCode, HttpStatus, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { UserIdParamDto } from '../common/dto/user-id-param.dto';
import { DeletionKeyPipe } from './deletion-key.pipe';
import { SelfConfirmationRequiredException } from './deletion.exceptions';
import { DeletionAcceptedDto } from './dto/deletion-accepted.dto';
import { UserDeletionAccess } from './user-deletion.access';
import { ApiDeleteUserDocs } from './user-deletion.docs';
import { UserDeletionService } from './user-deletion.service';

/** `@Headers` takes no pipes, so the header is checked in the handler, after the guard. */
const idempotencyKey = new DeletionKeyPipe('Idempotency-Key');

/** Course 3.1.6 §1.3.3: an admin deletes someone else; the files and the data go later (worker). */
@ApiTags('users')
@Controller('users')
export class UserDeletionController {
  constructor(
    private readonly access: UserDeletionAccess,
    private readonly deletion: UserDeletionService,
  ) {}

  @RequirePermission('users', 'delete', { critical: true })
  @Delete(':userId')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiDeleteUserDocs()
  async remove(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Headers('idempotency-key') rawKey: unknown,
  ): Promise<DeletionAcceptedDto> {
    const key = idempotencyKey.transform(rawKey);
    await this.access.assertForeign(
      actorUserId,
      userId,
      'UserDeletionController.remove',
      new SelfConfirmationRequiredException(),
    );
    const { jobId, status } = await this.deletion.acceptByAdmin(userId, key);
    return { jobId, status, statusUrl: `/users/${userId}/deletion-status` };
  }
}
