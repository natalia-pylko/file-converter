import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { OwnershipCheck } from '@/modules/authorization/ownership.check';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { ChallengeAcceptedDto } from '../common/challenge/dto/challenge-accepted.dto';
import type { ConfirmChallengeBody } from '../common/challenge/dto/confirm-challenge-body';
import { confirmChallengeBodyPipe } from '../common/challenge/dto/confirm-challenge-body';
import {
  RESEND_CHALLENGE_FIELDS,
  ResendChallengeDto,
} from '../common/challenge/dto/resend-challenge.dto';
import { UserIdParamDto } from '@/core/validation/user-id-param.dto';
import { SafeProfileDto } from '../common/safe-profile.dto';
import { StrictBodyPipe } from '@/core/validation/strict-body.pipe';
import { START_EMAIL_CHANGE_FIELDS, StartEmailChangeDto } from './dto/start-email-change.dto';
import {
  ApiConfirmEmailChangeDocs,
  ApiResendEmailChangeDocs,
  ApiStartEmailChangeDocs,
} from './email-change.docs';
import { EmailChangeService } from './email-change.service';

/** Course 3.1.5, 1.3.2–1.3.3: Self only. `users@update` and CSRF by the guard; the owner check here. */
@ApiTags('users')
@Controller('users')
export class EmailChangeController {
  constructor(
    private readonly ownership: OwnershipCheck,
    private readonly emailChange: EmailChangeService,
  ) {}

  @RequirePermission('users', 'update')
  @Post(':userId/email-change')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiStartEmailChangeDocs()
  start(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Body(new StrictBodyPipe(StartEmailChangeDto, START_EMAIL_CHANGE_FIELDS)) body: unknown,
  ): Promise<ChallengeAcceptedDto> {
    // Before any lookup: someone else's id is a 403 whether it exists or not (an admin uses PATCH).
    this.ownership.assert(userId, actorUserId, 'EmailChangeController.start');
    return this.emailChange.start(userId, (body as StartEmailChangeDto).newEmail);
  }

  @RequirePermission('users', 'update')
  @Post(':userId/email-change/resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiResendEmailChangeDocs()
  resend(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Body(new StrictBodyPipe(ResendChallengeDto, RESEND_CHALLENGE_FIELDS)) body: unknown,
  ): Promise<ChallengeAcceptedDto> {
    this.ownership.assert(userId, actorUserId, 'EmailChangeController.resend');
    return this.emailChange.resend(userId, (body as ResendChallengeDto).challengeId);
  }

  /** POST only: a GET of the letter's link (or a mail scanner) never changes anything. */
  @RequirePermission('users', 'update')
  @Post(':userId/email-change/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiConfirmEmailChangeDocs()
  confirm(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Body(confirmChallengeBodyPipe) body: ConfirmChallengeBody,
  ): Promise<SafeProfileDto> {
    this.ownership.assert(userId, actorUserId, 'EmailChangeController.confirm');
    return this.emailChange.confirm(userId, body);
  }
}
