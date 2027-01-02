import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { OwnershipCheck } from '@/modules/authorization/ownership.check';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { UserIdParamDto } from '../common/dto/user-id-param.dto';
import { SafeProfileDto } from '../common/safe-profile.dto';
import type { ConfirmEmailChangeBody } from './dto/confirm-email-change-body';
import { confirmEmailChangeBodyPipe } from './dto/confirm-email-change-body';
import { EmailChangeAcceptedDto } from './dto/email-change-accepted.dto';
import { EmailChangeBodyPipe } from './dto/email-change-body.pipe';
import { RESEND_EMAIL_CHANGE_FIELDS, ResendEmailChangeDto } from './dto/resend-email-change.dto';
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
    @Body(new EmailChangeBodyPipe(StartEmailChangeDto, START_EMAIL_CHANGE_FIELDS)) body: unknown,
  ): Promise<EmailChangeAcceptedDto> {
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
    @Body(new EmailChangeBodyPipe(ResendEmailChangeDto, RESEND_EMAIL_CHANGE_FIELDS)) body: unknown,
  ): Promise<EmailChangeAcceptedDto> {
    this.ownership.assert(userId, actorUserId, 'EmailChangeController.resend');
    return this.emailChange.resend(userId, (body as ResendEmailChangeDto).challengeId);
  }

  /** POST only: a GET of the letter's link (or a mail scanner) never changes anything. */
  @RequirePermission('users', 'update')
  @Post(':userId/email-change/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiConfirmEmailChangeDocs()
  confirm(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Body(confirmEmailChangeBodyPipe) body: ConfirmEmailChangeBody,
  ): Promise<SafeProfileDto> {
    this.ownership.assert(userId, actorUserId, 'EmailChangeController.confirm');
    return this.emailChange.confirm(userId, body);
  }
}
