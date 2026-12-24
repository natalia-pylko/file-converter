import { applyDecorators, BadRequestException } from '@nestjs/common';
import { getSchemaPath } from '@nestjs/swagger';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiOkResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOperation,
  ApiServiceUnavailableResponse,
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
import { INVALID_EMAIL_MESSAGE } from '@/core/validation/email.constants';
import { OwnershipDeniedException } from '@/modules/authorization/authorization.exceptions';

import { ChallengeNotSentException } from '../common/challenge/challenge-not-sent.exception';
import { ChallengeAcceptedDto } from '../common/challenge/dto/challenge-accepted.dto';
import { ChallengeNotSentResponseDto } from '../common/challenge/dto/challenge-not-sent-response.dto';
import { ConfirmChallengeLinkDto } from '../common/challenge/dto/confirm-challenge-link.dto';
import { ConfirmChallengeOtpDto } from '../common/challenge/dto/confirm-challenge-otp.dto';
import {
  CHALLENGE_ID_MESSAGE,
  ResendChallengeDto,
} from '../common/challenge/dto/resend-challenge.dto';
import { USER_ID_MESSAGE } from '@/core/validation/user-id-param.dto';
import { SafeProfileDto } from '../common/safe-profile.dto';
import { EmailTakenException } from '../users.exceptions';
import { StartEmailChangeDto } from './dto/start-email-change.dto';
import {
  EmailChangeClosedException,
  EmailChangeMailLimitException,
  SameEmailException,
} from './email-change.exceptions';

const SAMPLE_CHALLENGE = {
  id: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70',
  method: ConfirmationMethod.Otp,
};

/** Shared by the three routes: CSRF header, Self-only 403. */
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
      description: 'Only for your own userId, checked before any lookup; an admin uses PATCH',
      examples: {
        ownershipDenied: {
          summary: 'Someone else’s userId',
          value: errorExample(new OwnershipDeniedException()),
        },
      },
    }),
  );

type Examples = Record<string, { summary: string; value: unknown }>;

/** 429 and 503 of start and resend: the 60 s pause, 5 letters per hour, a letter that was not sent. */
const LetterLimits = (
  extra429: { description: string; examples: Examples } | null = null,
): MethodDecorator =>
  applyDecorators(
    ApiTooManyRequests(GLOBAL_THROTTLER, {
      description:
        'Per-IP limit, a letter less than 60 s ago, or 5 letters by this user in an hour' +
        (extra429 ? `; ${extra429.description}` : ''),
      examples: {
        ...extra429?.examples,
        cooldown: {
          summary: 'Less than 60 s since the last letter',
          value: errorExample(new ResendCooldownException(42)),
        },
        mailLimit: {
          summary: '5 letters in an hour',
          value: errorExample(new EmailChangeMailLimitException(1800)),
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
        'The letter was not sent: the challenge is kept, resend after retryAfterSeconds. ' +
        'Or the rate-limit store is unavailable.',
      examples: {
        notSent: {
          summary: 'SMTP failed after the challenge was saved',
          value: errorExample(new ChallengeNotSentException(SAMPLE_CHALLENGE, 60)),
        },
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
  );

export const ApiStartEmailChangeDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Start changing your email (users@update, only yourself)',
      description:
        'Sends a code or a link (server setting) to the new address; the email changes only on ' +
        'confirm. A new start replaces the open one. Order: session → CSRF → users@update → own ' +
        'userId (403) → current or taken address (409) → 60 s pause and 5 letters/hour (429).',
    }),
    SelfOnly(),
    ApiBody({ type: StartEmailChangeDto }),
    ApiAcceptedResponse({ type: ChallengeAcceptedDto }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Malformed userId or JSON; an unknown field (also `method`); invalid newEmail',
      examples: {
        email: {
          summary: 'Invalid newEmail',
          value: errorExample(new BadRequestException([INVALID_EMAIL_MESSAGE])),
        },
        unknownField: {
          summary: 'The client cannot pick the method',
          value: errorExample(new BadRequestException(['property method is not allowed'])),
        },
        malformedId: {
          summary: 'Malformed userId',
          value: errorExample(new BadRequestException([USER_ID_MESSAGE])),
        },
      },
    }),
    ApiConflictResponse({
      type: ErrorResponseDto,
      description: 'The new address is your current one, or belongs to another user',
      examples: {
        sameEmail: { summary: 'Current address', value: errorExample(new SameEmailException()) },
        emailTaken: { summary: 'Address taken', value: errorExample(new EmailTakenException()) },
      },
    }),
    LetterLimits(),
  );

/** 409 of a challenge that can no longer be used (resend and confirm). */
const ClosedChallenge = (): MethodDecorator =>
  ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'The challenge was closed by an admin’s direct email change, or the address was taken by ' +
      'someone else (found at resend or confirm): start again with another address',
    example: errorExample(new EmailChangeClosedException()),
  });

export const ApiResendEmailChangeDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Send the email change letter again (users@update, only yourself)',
      description:
        'Same challenge, method and address; a new code or link, attempts back to 0, the old ' +
        'secret stops working at once. 60 s pause and 5 letters/hour as for start.',
    }),
    SelfOnly(),
    ApiBody({ type: ResendChallengeDto }),
    ApiAcceptedResponse({ type: ChallengeAcceptedDto }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description:
        'Malformed userId, JSON or challengeId; an unknown field; a challenge that does not exist, ' +
        'is someone else’s, was replaced, confirmed or closed because the user is no longer active',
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
    ClosedChallenge(),
    LetterLimits({
      description: '5 wrong codes closed the challenge (start again)',
      examples: {
        attemptsExhausted: {
          summary: '5 wrong codes',
          value: errorExample(new ConfirmationAttemptsExhaustedException()),
        },
      },
    }),
  );

export const ApiConfirmEmailChangeDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Confirm the new email with the code or link (users@update, only yourself)',
      description:
        'Needs the same signed-in session: the link opens a frontend page that POSTs the token; ' +
        'opening the link alone changes nothing. Send token, or challengeId with code. ' +
        '5 wrong codes close the challenge (the 5th answer is still 400, then 429). On success ' +
        'the email and updatedAt change and the safe profile is returned.',
    }),
    SelfOnly(),
    ApiExtraModels(ConfirmChallengeOtpDto, ConfirmChallengeLinkDto),
    ApiBody({
      schema: {
        oneOf: [
          { $ref: getSchemaPath(ConfirmChallengeOtpDto) },
          { $ref: getSchemaPath(ConfirmChallengeLinkDto) },
        ],
      },
    }),
    ApiOkResponse({ type: SafeProfileDto }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description:
        'Malformed userId, JSON, code or token; both or neither variant; a wrong, expired, ' +
        'unknown, someone else’s, replaced or confirmed challenge, or one of another method',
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
      },
    }),
    ClosedChallenge(),
    ApiTooManyRequests(GLOBAL_THROTTLER, {
      description: 'Per-IP limit, or 5 wrong codes closed the challenge (start again)',
      examples: {
        attemptsExhausted: {
          summary: '5 wrong codes',
          value: errorExample(new ConfirmationAttemptsExhaustedException()),
        },
      },
    }),
  );
