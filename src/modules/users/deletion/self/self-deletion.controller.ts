import { Body, Controller, Headers, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';

import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';
import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { OptionalCurrentUserId } from '@/modules/authorization/optional-current-user-id.decorator';
import { OwnershipCheck } from '@/modules/authorization/ownership.check';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { ChallengeAcceptedDto } from '../../common/challenge/dto/challenge-accepted.dto';
import type { ConfirmChallengeBody } from '../../common/challenge/dto/confirm-challenge-body';
import { confirmChallengeBodyPipe } from '../../common/challenge/dto/confirm-challenge-body';
import {
  RESEND_CHALLENGE_FIELDS,
  ResendChallengeDto,
} from '../../common/challenge/dto/resend-challenge.dto';
import { UserIdParamDto } from '@/core/validation/user-id-param.dto';
import { StrictBodyPipe } from '@/core/validation/strict-body.pipe';
import { DeletionKeyPipe } from '../deletion-key.pipe';
import type { AcceptedDeletion } from '../deletion.types';
import { DeletionAcceptedDto } from '../dto/deletion-accepted.dto';
import { assertEmptyBody } from './assert-empty-body';
import { SelfDeletionChallengeService } from './self-deletion-challenge.service';
import {
  ApiConfirmSelfDeletionDocs,
  ApiResendSelfDeletionDocs,
  ApiStartSelfDeletionDocs,
} from './self-deletion.docs';
import { SelfDeletionService } from './self-deletion.service';

/** `@Headers` takes no pipes, so the header is checked in the handler, after the guard. */
const idempotencyKey = new DeletionKeyPipe('Idempotency-Key');

/** Course 3.1.6, 1.3.1–1.3.2: Self only. `users@delete` and CSRF by the guard; the owner check here. */
@ApiTags('users')
@Controller('users')
export class SelfDeletionController {
  constructor(
    private readonly ownership: OwnershipCheck,
    private readonly challenges: SelfDeletionChallengeService,
    private readonly deletion: SelfDeletionService,
    private readonly cookies: AuthCookies,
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

  /** POST only: a GET of the letter's link (or a mail scanner) never deletes anything. */
  @RequirePermission('users', 'delete', { critical: true, replayHeader: 'Idempotency-Key' })
  @Post(':userId/deletion-confirm')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiConfirmSelfDeletionDocs()
  async confirm(
    @OptionalCurrentUserId() actorUserId: string | undefined,
    @Param() { userId }: UserIdParamDto,
    @Headers('idempotency-key') rawKey: unknown,
    @Body(confirmChallengeBodyPipe) body: ConfirmChallengeBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<DeletionAcceptedDto> {
    const key = idempotencyKey.transform(rawKey);
    // First: the accepted request ended the session, so its repeat comes without one.
    const deletionJob =
      (await this.deletion.findJobByKey(userId, key)) ??
      (await this.confirmNewDeletion(actorUserId, userId, key, body));
    // Someone else may have signed in since: their session is not the one that ended.
    if (actorUserId === undefined || actorUserId === userId) {
      this.cookies.clear(reply);
    }
    return DeletionAcceptedDto.of(userId, deletionJob);
  }

  private async confirmNewDeletion(
    actorUserId: string | undefined,
    userId: string,
    key: string,
    body: ConfirmChallengeBody,
  ): Promise<AcceptedDeletion> {
    if (actorUserId === undefined) {
      throw new InvalidSessionException();
    }
    this.ownership.assert(userId, actorUserId, 'SelfDeletionController.confirm');
    return this.deletion.confirmDeletion(userId, key, body);
  }
}
