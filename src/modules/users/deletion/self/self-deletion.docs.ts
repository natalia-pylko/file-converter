import { applyDecorators, BadRequestException } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOperation,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { ResendCooldownException } from '@/core/email-challenge/email-challenge.exceptions';
import {
  ErrorResponseDto,
  errorExample,
  LIMITS_UNAVAILABLE_EXAMPLE,
} from '@/core/http/errors/error-response.dto';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER } from '@/core/throttler/use-throttler.decorator';
import { OwnershipDeniedException } from '@/modules/authorization/authorization.exceptions';

import { ChallengeNotSentException } from '../../common/challenge/challenge-not-sent.exception';
import { ChallengeAcceptedDto } from '../../common/challenge/dto/challenge-accepted.dto';
import { ChallengeNotSentResponseDto } from '../../common/challenge/dto/challenge-not-sent-response.dto';
import { USER_ID_MESSAGE } from '../../common/dto/user-id-param.dto';
import {
  DeletionAlreadyStartedException,
  DeletionMailLimitException,
  DeletionNotReadyException,
  DeletionUnavailableException,
} from '../deletion.exceptions';
import { EMPTY_BODY_MESSAGE } from './assert-empty-body';

const SAMPLE_CHALLENGE = {
  id: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70',
  method: ConfirmationMethod.Otp,
};

const NOT_READY = {
  summary: 'Some user data has no eraser, nothing is written or sent',
  value: errorExample(new DeletionNotReadyException()),
};

/** Shared by the self deletion routes: CSRF header, Self-only 403. */
const SelfOnly = (): MethodDecorator =>
  applyDecorators(
    ApiHeader({
      name: 'X-CSRF-Protection',
      required: false,
      description: 'Must be `1` when the request comes from another trusted origin',
      schema: { type: 'string', enum: ['1'] },
    }),
    ApiForbiddenResponse({
      type: ErrorResponseDto,
      description: 'Only for your own userId, checked before any lookup; an admin uses DELETE',
      examples: {
        ownershipDenied: {
          summary: 'Someone else’s userId',
          value: errorExample(new OwnershipDeniedException()),
        },
      },
    }),
  );

type Examples = Record<string, { summary: string; value: unknown }>;

/** 409, 429 and 503 of start and resend. */
const LetterErrors = (extra429: Examples = {}): MethodDecorator =>
  applyDecorators(
    ApiConflictResponse({
      type: ErrorResponseDto,
      description: 'The account is already being deleted; no letter is sent',
      example: errorExample(new DeletionAlreadyStartedException()),
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER, {
      description:
        'Per-IP limit, a letter less than 60 s ago, or 5 letters by this user in an hour',
      examples: {
        ...extra429,
        cooldown: {
          summary: 'Less than 60 s since the last letter',
          value: errorExample(new ResendCooldownException(42)),
        },
        mailLimit: {
          summary: '5 letters in an hour',
          value: errorExample(new DeletionMailLimitException(1800)),
        },
      },
      headers: {
        'Retry-After': {
          description: 'Seconds until the next letter is allowed (pause, letter and per-IP limits)',
          schema: { type: 'integer' },
        },
      },
    }),
    ApiServiceUnavailableResponse({
      type: ChallengeNotSentResponseDto,
      description:
        'The letter was not sent: the challenge is kept, resend after retryAfterSeconds. Or, ' +
        'without those fields: the challenge may not be saved (start again later), some user data has no eraser, or the ' +
        'rate-limit store is unavailable.',
      examples: {
        notSent: {
          summary: 'SMTP failed after the challenge was saved',
          value: errorExample(new ChallengeNotSentException(SAMPLE_CHALLENGE, 60)),
        },
        failed: {
          summary: 'The challenge may not be saved, no letter went out',
          value: errorExample(new DeletionUnavailableException()),
        },
        notReady: NOT_READY,
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
  );

export const ApiStartSelfDeletionDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Start deleting your own account (users@delete, only yourself)',
      description:
        'Sends a code or a link (server setting) to your current email; nothing is deleted before ' +
        'the confirm. The request has no body. A new start replaces the open challenge. Order: ' +
        'session → CSRF → users@delete → userId and body (400) → own userId (403) → every ' +
        'module can erase its data (503) → a deletion already started (409) → 60 s pause and 5 letters/hour (429).',
    }),
    SelfOnly(),
    ApiAcceptedResponse({ type: ChallengeAcceptedDto }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Malformed userId, or a non-empty body',
      examples: {
        body: {
          summary: 'The client cannot pick the method or the address',
          value: errorExample(new BadRequestException([EMPTY_BODY_MESSAGE])),
        },
        malformedId: {
          summary: 'Malformed userId',
          value: errorExample(new BadRequestException([USER_ID_MESSAGE])),
        },
      },
    }),
    LetterErrors(),
  );
