import { BadRequestException, applyDecorators } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  getSchemaPath,
} from '@nestjs/swagger';

import {
  DATABASE_UNAVAILABLE_EXAMPLE,
  ErrorResponseDto,
  errorExample,
  LIMITS_UNAVAILABLE_EXAMPLE,
} from '@/core/http/errors/error-response.dto';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { ThrottlerName } from '@/core/throttler/use-throttler.decorator';
import { ConfirmationRequiredResponseDto } from '@/modules/auth/email-challenge/confirmation-required-response.dto';
import {
  ConfirmationAttemptsExhaustedException,
  ConfirmationEmailNotSentException,
  InvalidConfirmationException,
  ResendCooldownException,
} from '@/modules/auth/email-challenge/email-challenge.exceptions';
import { PASSWORD_DIGIT_MESSAGE } from '@/modules/auth/password/password-policy.decorator';
import { EmailTakenException } from '@/modules/users/users.exceptions';

import { ConfirmMagicLinkDto } from './dto/confirm-magic-link.dto';
import { ConfirmOtpDto, INVALID_CODE_MESSAGE } from './dto/confirm-otp.dto';
import { INVALID_EMAIL_MESSAGE } from '@/core/validation/email.constants';
import { RegisterResponseDto } from './dto/register-response.dto';
import { NoPendingConfirmationException } from './email-confirmation/email-confirmation.exceptions';

// Swagger examples from the same exception classes the code throws, so they cannot drift.
const LETTER_NOT_SENT = {
  summary: 'Letter not sent',
  value: errorExample(new ConfirmationEmailNotSentException()),
};

/** OpenAPI for `POST /auth/register`. */
export const ApiRegisterDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Register a new user (guest)',
      description:
        'Confirmation off: creates an active account (201). Confirmation on: creates a pending ' +
        'account and emails a code or a link (202); the code/token is never in the response. ' +
        'Does not log in: no tokens or cookies.',
    }),
    ApiCreatedResponse({
      type: RegisterResponseDto,
      description: 'Confirmation off: user is active',
    }),
    ApiAcceptedResponse({
      type: ConfirmationRequiredResponseDto,
      description: 'Confirmation on: user is pending, the letter is sent',
    }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Invalid email or password policy',
      example: errorExample(
        new BadRequestException([INVALID_EMAIL_MESSAGE, PASSWORD_DIGIT_MESSAGE]),
      ),
    }),
    ApiConflictResponse({
      type: ErrorResponseDto,
      description: 'Email is already registered (pending accounts included)',
      example: errorExample(new EmailTakenException()),
    }),
    ApiTooManyRequests(ThrottlerName.Register),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'Letter not sent (the pending account stays — use resend, not register), ' +
        'or the database is unavailable',
      examples: {
        letterNotSent: LETTER_NOT_SENT,
        database: DATABASE_UNAVAILABLE_EXAMPLE,
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
  );

/** OpenAPI for `POST /auth/register/confirm`; the class needs `@ApiExtraModels` for both body DTOs. */
export const ApiConfirmDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Confirm the email of a pending registration',
      description:
        'Send either `attemptId` + `code` (OTP) or `token` (magic link: everything after ' +
        '`#token=` in the link from the letter). Opening the link does not confirm by itself. ' +
        '5 wrong codes lock the attempt (429); a new code comes only through resend.',
    }),
    ApiBody({
      schema: {
        oneOf: [
          { $ref: getSchemaPath(ConfirmOtpDto) },
          { $ref: getSchemaPath(ConfirmMagicLinkDto) },
        ],
      },
      examples: {
        otp: {
          summary: 'Code (OTP)',
          value: { attemptId: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70', code: '004217' },
        },
        magicLink: {
          summary: 'Magic link token',
          value: { token: 'q3Zr1dC0b8yXnV6m2Lk9Pw4sT7aE5hJ0uF1gR2iO3pM' },
        },
      },
    }),
    ApiOkResponse({ type: RegisterResponseDto, description: 'Email confirmed, user is active' }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Malformed body, or the code/token is wrong, expired, already used or unknown',
      examples: {
        validation: {
          summary: 'Malformed body',
          value: errorExample(new BadRequestException([INVALID_CODE_MESSAGE])),
        },
        invalid: {
          summary: 'Wrong, expired, used or unknown code/token',
          value: errorExample(new InvalidConfirmationException()),
        },
      },
    }),
    ApiTooManyRequests(ThrottlerName.Confirm, {
      description: 'Too many wrong codes for this attempt (use resend), or rate limit exceeded',
      examples: {
        attemptsExhausted: {
          summary: '5 wrong codes: request a new one via resend',
          value: errorExample(new ConfirmationAttemptsExhaustedException()),
        },
      },
      headers: {
        'Retry-After-confirm': {
          description:
            'Rate limit only: seconds until this IP may call confirm again. ' +
            'Not sent for exhausted attempts — only resend unlocks them',
          schema: { type: 'integer' },
        },
      },
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Database or rate-limit store unavailable',
      examples: { database: DATABASE_UNAVAILABLE_EXAMPLE, limits: LIMITS_UNAVAILABLE_EXAMPLE },
    }),
  );

/** OpenAPI for `POST /auth/register/resend`. */
export const ApiResendDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Send a new confirmation code or link',
      description:
        'Same `attemptId`; the previous code/link stops working, the 10-minute TTL and the ' +
        '5 attempts start over. The method is the one of the pending registration, not the ' +
        'current server setting. Once a minute per email.',
    }),
    ApiAcceptedResponse({
      type: ConfirmationRequiredResponseDto,
      description: 'A new letter is sent',
    }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Invalid email, or no pending confirmation for it (unknown or already active)',
      examples: {
        validation: {
          summary: 'Invalid email',
          value: errorExample(new BadRequestException([INVALID_EMAIL_MESSAGE])),
        },
        notPending: {
          summary: 'Unknown or already active email (same answer for both)',
          value: errorExample(new NoPendingConfirmationException()),
        },
      },
    }),
    ApiTooManyRequests(ThrottlerName.Resend, {
      description: 'Less than 60 s since the last letter for this email, or the per-IP rate limit',
      examples: {
        cooldown: {
          summary: 'Once a minute per email (see Retry-After)',
          value: errorExample(new ResendCooldownException()),
        },
      },
      headers: {
        'Retry-After': {
          description:
            'Seconds until resend is allowed for this email (60 s cooldown), ' +
            'or until this IP may call the API again (global rate limit)',
          schema: { type: 'integer' },
        },
      },
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'Letter not sent (resend can be retried at once), or the database is unavailable',
      examples: {
        letterNotSent: LETTER_NOT_SENT,
        database: DATABASE_UNAVAILABLE_EXAMPLE,
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
  );
