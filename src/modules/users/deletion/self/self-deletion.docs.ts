import { applyDecorators, BadRequestException } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOperation,
  ApiServiceUnavailableResponse,
  getSchemaPath,
} from '@nestjs/swagger';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import {
  ConfirmationAttemptsExhaustedException,
  InvalidConfirmationException,
  ResendCooldownException,
} from '@/core/email-challenge/email-challenge.exceptions';
import {
  ErrorResponseDto,
  errorExample,
  LIMITS_UNAVAILABLE_EXAMPLE,
} from '@/core/http/errors/error-response.dto';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER } from '@/core/throttler/use-throttler.decorator';
import { OwnershipDeniedException } from '@/modules/authorization/authorization.exceptions';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';

import { ChallengeNotSentException } from '../../common/challenge/challenge-not-sent.exception';
import { ChallengeAcceptedDto } from '../../common/challenge/dto/challenge-accepted.dto';
import { ChallengeNotSentResponseDto } from '../../common/challenge/dto/challenge-not-sent-response.dto';
import { ConfirmChallengeLinkDto } from '../../common/challenge/dto/confirm-challenge-link.dto';
import { ConfirmChallengeOtpDto } from '../../common/challenge/dto/confirm-challenge-otp.dto';
import {
  CHALLENGE_ID_MESSAGE,
  ResendChallengeDto,
} from '../../common/challenge/dto/resend-challenge.dto';
import { USER_ID_MESSAGE } from '@/core/validation/user-id-param.dto';
import { deletionKeyMessage } from '../deletion-key.pipe';
import {
  DeletionAlreadyStartedException,
  DeletionMailLimitException,
  DeletionInconsistentException,
  DeletionNotReadyException,
  DeletionUnavailableException,
  IdempotencyKeyConflictException,
} from '../deletion.exceptions';
import { DeletionAcceptedDto } from '../dto/deletion-accepted.dto';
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

const ATTEMPTS_EXHAUSTED = {
  summary: '5 wrong codes closed the challenge, start again',
  value: errorExample(new ConfirmationAttemptsExhaustedException()),
};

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

export const ApiResendSelfDeletionDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Send the deletion letter again (users@delete, only yourself)',
      description:
        'Same challenge and method, a new code or link to your current email; attempts back to 0, ' +
        'the old secret stops working at once. 60 s pause and 5 letters/hour as for start.',
    }),
    SelfOnly(),
    ApiBody({ type: ResendChallengeDto }),
    ApiAcceptedResponse({ type: ChallengeAcceptedDto }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description:
        'Malformed userId, JSON or challengeId; an unknown field; a challenge that does not exist, ' +
        'is someone else’s, or was replaced, confirmed or closed (email changed, user blocked)',
      examples: {
        invalidChallenge: {
          summary: 'Unknown, replaced or confirmed challenge',
          value: errorExample(new InvalidConfirmationException()),
        },
        challengeId: {
          summary: 'Malformed challengeId',
          value: errorExample(new BadRequestException([CHALLENGE_ID_MESSAGE])),
        },
      },
    }),
    LetterErrors({ attemptsExhausted: ATTEMPTS_EXHAUSTED }),
  );

export const ApiConfirmSelfDeletionDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Confirm deleting your own account with the code or link (irreversible)',
      description:
        'Opening the link changes nothing: its page POSTs the token from the same signed-in ' +
        'session. On success the account becomes `deleting`, loses its roles, both auth cookies ' +
        'are expired; files and personal data are erased later. Lost the answer? Send the same ' +
        'request again: a key that already created your job returns it with its current status, ' +
        'also without a session (the first request ended it) and without checking the secret. ' +
        'Without a session a new key is 401. 5 wrong codes close the challenge (the 5th answer is ' +
        'still 400, then 429). Read the progress with the key as `Deletion-Receipt`.',
    }),
    SelfOnly(),
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      description: 'Chosen by the client, becomes the job id and the receipt; reuse it to retry',
      schema: { type: 'string', pattern: '^[0-9a-f]{32}$' },
    }),
    ApiExtraModels(ConfirmChallengeOtpDto, ConfirmChallengeLinkDto),
    ApiBody({
      schema: {
        oneOf: [
          { $ref: getSchemaPath(ConfirmChallengeOtpDto) },
          { $ref: getSchemaPath(ConfirmChallengeLinkDto) },
        ],
      },
    }),
    ApiAcceptedResponse({
      type: DeletionAcceptedDto,
      description:
        'Accepted, or already accepted (then the jobId may differ from the key). Expires both ' +
        'auth cookies unless another user is signed in.',
    }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description:
        'Malformed userId, Idempotency-Key, JSON, code or token; both or neither variant; a wrong, ' +
        'expired, unknown, someone else’s or closed challenge, or one of another method',
      examples: {
        invalidConfirmation: {
          summary: 'Wrong or expired code, used or unknown challenge',
          value: errorExample(new InvalidConfirmationException()),
        },
        bothVariants: {
          summary: 'token together with challengeId or code',
          value: errorExample(
            new BadRequestException(['send either token, or challengeId with code — not both']),
          ),
        },
        idempotencyKey: {
          summary: 'Bad Idempotency-Key',
          value: errorExample(new BadRequestException([deletionKeyMessage('Idempotency-Key')])),
        },
      },
    }),
    ApiConflictResponse({
      type: ErrorResponseDto,
      description:
        'The key belongs to another user’s job, or no active RBAC admin would remain (the code ' +
        'stays valid)',
      examples: {
        keyConflict: {
          summary: 'Key used for another user',
          value: errorExample(new IdempotencyKeyConflictException()),
        },
        lastManager: {
          summary: 'You are the last active RBAC admin',
          value: errorExample(new LastRbacManagerException()),
        },
      },
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER, {
      description: 'Per-IP limit, or 5 wrong codes closed the challenge (start again)',
      examples: { attemptsExhausted: ATTEMPTS_EXHAUSTED },
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'The deletion failed (the outcome may be unknown, a retry with the same key is safe), the ' +
        'deletion state is inconsistent, some user data has no eraser, or the rate-limit store is ' +
        'unavailable',
      examples: {
        failed: {
          summary: 'Outcome may be unknown, retry with the same key',
          value: errorExample(new DeletionUnavailableException()),
        },
        inconsistent: {
          summary: 'Marked for deletion without a job',
          value: errorExample(new DeletionInconsistentException()),
        },
        notReady: NOT_READY,
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
  );
