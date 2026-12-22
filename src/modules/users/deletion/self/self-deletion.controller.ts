import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { OwnershipCheck } from '@/modules/authorization/ownership.check';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { ChallengeAcceptedDto } from '../../common/challenge/dto/challenge-accepted.dto';
import {
  RESEND_CHALLENGE_FIELDS,
  ResendChallengeDto,
} from '../../common/challenge/dto/resend-challenge.dto';
import { UserIdParamDto } from '../../common/dto/user-id-param.dto';
import { StrictBodyPipe } from '../../common/strict-body.pipe';
import { assertEmptyBody } from './assert-empty-body';
import { SelfDeletionChallengeService } from './self-deletion-challenge.service';
import { ApiResendSelfDeletionDocs, ApiStartSelfDeletionDocs } from './self-deletion.docs';

/** Course 3.1.6, 1.3.1–1.3.2: Self only. `users@delete` and CSRF by the guard; the owner check here. */
@ApiTags('users')
@Controller('users')
export class SelfDeletionController {
  constructor(
    private readonly ownership: OwnershipCheck,
    private readonly challenges: SelfDeletionChallengeService,
  ) {}

  @RequirePermission('users', 'delete')
  @Post(':userId/deletion-challenge')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiStartSelfDeletionDocs()
  start(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Body() body: unknown,
  ): Promise<ChallengeAcceptedDto> {
    assertEmptyBody(body);
    // Before any lookup: someone else's id is a 403 whether it exists or not (an admin uses DELETE).
    this.ownership.assert(userId, actorUserId, 'SelfDeletionController.start');
    return this.challenges.start(userId);
  }

  @RequirePermission('users', 'delete')
  @Post(':userId/deletion-challenge/resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiResendSelfDeletionDocs()
  resend(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Body(new StrictBodyPipe(ResendChallengeDto, RESEND_CHALLENGE_FIELDS)) body: unknown,
  ): Promise<ChallengeAcceptedDto> {
    this.ownership.assert(userId, actorUserId, 'SelfDeletionController.resend');
    return this.challenges.resend(userId, (body as ResendChallengeDto).challengeId);
  }
}
