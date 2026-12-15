import { BadRequestException, applyDecorators } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiExtraModels,
  ApiNoContentResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';

import {
  DATABASE_UNAVAILABLE_EXAMPLE,
  ErrorResponseDto,
  errorExample,
  LIMITS_UNAVAILABLE_EXAMPLE,
} from '@/core/http/errors/error-response.dto';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER, ThrottlerName } from '@/core/throttler/use-throttler.decorator';
import {
  InvalidCredentialsException,
  InvalidSessionException,
  TokenSigningFailedException,
  TooManyLoginFailuresException,
} from '@/modules/auth/auth.exceptions';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { ConfirmationRequiredResponseDto } from '@/modules/auth/email-challenge/confirmation-required-response.dto';
import {
  InvalidConfirmationException,
  ResendCooldownException,
} from '@/modules/auth/email-challenge/email-challenge.exceptions';
import { RESEND_COOLDOWN_SECONDS } from '@/modules/auth/email-challenge/email-challenge.policy';
import {
  INVALID_ATTEMPT_ID_MESSAGE,
  INVALID_CODE_MESSAGE,
} from '@/modules/auth/registration/dto/confirm-otp.dto';
import { INVALID_EMAIL_MESSAGE } from '@/modules/auth/registration/dto/register.dto';

import { ConfirmationEmailNotSentResponseDto } from './confirmation/dto/confirmation-email-not-sent-response.dto';
import { LoginConfirmMagicLinkDto } from './confirmation/dto/login-confirm-magic-link.dto';
import { LoginConfirmOtpDto } from './confirmation/dto/login-confirm-otp.dto';
import {
  LoginAttemptsExhaustedException,
  LoginConfirmationEmailNotSentException,
} from './confirmation/login-confirmation.exceptions';

const EXAMPLE_ATTEMPT = {
  id: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70',
  method: ConfirmationMethod.Otp,
};

// OpenAPI allows one entry per header name: both cookies are described in it.
const PAIR_SET_COOKIE = {
  'Set-Cookie': {
    description:
      '`access_token=…; Path=/; Max-Age=900` and `refresh_token=…; Path=/auth/refresh; ' +
      'Max-Age=2592000`, both `HttpOnly; Secure; SameSite=Strict` (`None` for a cross-site frontend)',
    schema: { type: 'string' },
  },
};

/** 503 of every route that issues a token pair. */
const tokensUnavailable = (description: string): MethodDecorator =>
  ApiServiceUnavailableResponse({
    type: ErrorResponseDto,
    description,
    examples: {
      tokens: { summary: 'Signing failed', value: errorExample(new TokenSigningFailedException()) },
      database: DATABASE_UNAVAILABLE_EXAMPLE,
      limits: LIMITS_UNAVAILABLE_EXAMPLE,
    },
  });

/** OpenAPI for `POST /auth/login`; kept out of the controller so the handler stays readable. */
export const ApiLoginDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Log in with email and password',
      description:
        'Sets two HttpOnly cookies: `access_token` (15 min, Path=/) and `refresh_token` ' +
        '(30 days, Path=/auth/refresh). Tokens are never in the body. One 401 ' +
        '`invalid_credentials` for an unknown email, a wrong password or an inactive account. ' +
        'With email confirmation on (server setting) the right password gives 202 and a letter ' +
        'with a code or link instead of the cookies.',
    }),
    ApiNoContentResponse({
      description: 'Logged in: both cookies are set',
      headers: PAIR_SET_COOKIE,
    }),
    ApiAcceptedResponse({
      type: ConfirmationRequiredResponseDto,
      description:
        'Email confirmation on: the letter is sent, no cookie yet. Finish with ' +
        'POST /auth/login/confirm; another letter via POST /auth/login/resend',
    }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Invalid email or missing password',
      example: errorExample(new BadRequestException([INVALID_EMAIL_MESSAGE])),
    }),
    ApiUnauthorizedResponse({
      type: ErrorResponseDto,
      description: 'Unknown email, wrong password or inactive account (one answer for all)',
      example: errorExample(new InvalidCredentialsException()),
    }),
    ApiTooManyRequests(ThrottlerName.Login, {
      description:
        '5 failed logins for this email from this IP in 15 minutes, a letter sent less than ' +
        `${RESEND_COOLDOWN_SECONDS} s ago (email confirmation on), or the per-IP limit`,
      examples: {
        failures: {
          summary: '5 failures for this email + IP (see Retry-After)',
          value: errorExample(new TooManyLoginFailuresException()),
        },
        cooldown: {
          summary: 'A letter was sent less than a minute ago (see Retry-After)',
          value: errorExample(new ResendCooldownException()),
        },
      },
      headers: {
        'Retry-After': {
          description:
            'Seconds until this email may be tried again from this IP, until a new letter ' +
            'may be sent, or until this IP may call the API again (global rate limit)',
          schema: { type: 'integer' },
        },
      },
    }),
    ApiExtraModels(ErrorResponseDto, ConfirmationEmailNotSentResponseDto),
    ApiServiceUnavailableResponse({
      // Only the unsent letter carries the attempt: the other two are plain errors.
      schema: {
        oneOf: [
          { $ref: getSchemaPath(ErrorResponseDto) },
          { $ref: getSchemaPath(ConfirmationEmailNotSentResponseDto) },
        ],
      },
      description:
        'Database unavailable or tokens could not be signed (no cookie is set), or the ' +
        'confirmation letter was not sent: the attempt stays, retry via resend after the pause ' +
        '(the previous attempt is already replaced, its code no longer works)',
      examples: {
        tokens: {
          summary: 'Signing failed',
          value: errorExample(new TokenSigningFailedException()),
        },
        database: DATABASE_UNAVAILABLE_EXAMPLE,
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
        email: {
          summary: 'Letter not sent',
          value: errorExample(
            new LoginConfirmationEmailNotSentException(EXAMPLE_ATTEMPT, RESEND_COOLDOWN_SECONDS),
          ),
        },
      },
    }),
  );

/** OpenAPI for `POST /auth/login/confirm`. */
export const ApiLoginConfirmDocs = (): MethodDecorator =>
  applyDecorators(
    ApiExtraModels(LoginConfirmOtpDto, LoginConfirmMagicLinkDto),
    ApiOperation({
      summary: 'Finish login with the code or link from the letter',
      description:
        'Send either `attemptId` + `code` (OTP) or `token` (magic link: everything after ' +
        '`#token=` in the link from the letter). The right one sets the same two cookies as ' +
        'login. The attempt is valid for 10 minutes after the last letter; 5 wrong codes ' +
        'lock it (429) for good: start a new login.',
    }),
    ApiBody({
      schema: {
        oneOf: [
          { $ref: getSchemaPath(LoginConfirmOtpDto) },
          { $ref: getSchemaPath(LoginConfirmMagicLinkDto) },
        ],
      },
      examples: {
        otp: {
          summary: 'Code (OTP)',
          value: { attemptId: EXAMPLE_ATTEMPT.id, code: '004217' },
        },
        magicLink: {
          summary: 'Magic link token',
          value: { token: `${EXAMPLE_ATTEMPT.id}.q3Zr1dC0b8yXnV6m2Lk9Pw4sT7aE5hJ0uF1gR2iO3pM` },
        },
      },
    }),
    ApiNoContentResponse({
      description: 'Logged in: both cookies are set',
      headers: PAIR_SET_COOKIE,
    }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description:
        'Malformed body, or the code/link is wrong, expired, already used, of the other ' +
        'method or unknown (one answer for all)',
      examples: {
        validation: {
          summary: 'Malformed body',
          value: errorExample(new BadRequestException([INVALID_CODE_MESSAGE])),
        },
        invalid: {
          summary: 'Wrong, expired, used or unknown code/link',
          value: errorExample(new InvalidConfirmationException()),
        },
      },
    }),
    ApiUnauthorizedResponse({
      type: ErrorResponseDto,
      description: 'The account was blocked after the password step: the attempt is closed',
      example: errorExample(new InvalidCredentialsException()),
    }),
    ApiTooManyRequests(ThrottlerName.Confirm, {
      description: '5 wrong codes for this attempt (start a new login), or the rate limit',
      examples: {
        attemptsExhausted: {
          summary: '5 wrong codes: start a new login',
          value: errorExample(new LoginAttemptsExhaustedException()),
        },
      },
      headers: {
        'Retry-After-confirm': {
          description:
            'Rate limit only: seconds until this IP may call confirm again. ' +
            'Not sent for exhausted attempts — only a new login helps',
          schema: { type: 'integer' },
        },
      },
    }),
    tokensUnavailable(
      'Database unavailable or tokens could not be signed; no cookie is set and the attempt ' +
        'stays open, so the same code or link can be sent again',
    ),
  );

/** OpenAPI for `POST /auth/login/resend`. */
export const ApiLoginResendDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Send a new login code or link',
      description:
        'Same `attemptId`; the previous code/link stops working, the 10-minute TTL and the ' +
        '5 code entries start over. The method is the one of the attempt, not the current ' +
        'server setting. An expired attempt may be resent; once a minute per attempt.',
    }),
    ApiAcceptedResponse({
      type: ConfirmationRequiredResponseDto,
      description: 'A new letter is sent',
    }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description:
        'Malformed attemptId, or the attempt is unknown, confirmed, replaced or closed ' +
        'earlier because the account was no longer active (one answer for all)',
      examples: {
        validation: {
          summary: 'Malformed attemptId',
          value: errorExample(new BadRequestException([INVALID_ATTEMPT_ID_MESSAGE])),
        },
        invalid: {
          summary: 'Unknown or closed attempt',
          value: errorExample(new InvalidConfirmationException()),
        },
      },
    }),
    ApiUnauthorizedResponse({
      type: ErrorResponseDto,
      description: 'The account is no longer active: the attempt is closed, no letter',
      example: errorExample(new InvalidCredentialsException()),
    }),
    ApiTooManyRequests(ThrottlerName.Resend, {
      description:
        `Less than ${RESEND_COOLDOWN_SECONDS} s since the last letter, 5 wrong codes ` +
        '(start a new login), or the rate limit',
      examples: {
        cooldown: {
          summary: 'Once a minute per attempt (see Retry-After)',
          value: errorExample(new ResendCooldownException()),
        },
        attemptsExhausted: {
          summary: '5 wrong codes: start a new login',
          value: errorExample(new LoginAttemptsExhaustedException()),
        },
      },
      headers: {
        'Retry-After': {
          description:
            'Seconds until a new letter may be sent for this attempt (60 s pause), ' +
            'or until this IP may call the API again (global rate limit)',
          schema: { type: 'integer' },
        },
      },
    }),
    ApiExtraModels(ErrorResponseDto, ConfirmationEmailNotSentResponseDto),
    ApiServiceUnavailableResponse({
      // Only the unsent letter carries the attempt: the database outage is a plain error.
      schema: {
        oneOf: [
          { $ref: getSchemaPath(ErrorResponseDto) },
          { $ref: getSchemaPath(ConfirmationEmailNotSentResponseDto) },
        ],
      },
      description:
        'Database unavailable, or the letter was not sent: the new code is saved, ' +
        'retry after the pause',
      examples: {
        database: DATABASE_UNAVAILABLE_EXAMPLE,
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
        email: {
          summary: 'Letter not sent',
          value: errorExample(
            new LoginConfirmationEmailNotSentException(EXAMPLE_ATTEMPT, RESEND_COOLDOWN_SECONDS),
          ),
        },
      },
    }),
  );

/** OpenAPI for `POST /auth/refresh`. */
export const ApiRefreshDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Get a new token pair with the refresh cookie',
      description:
        'Reads `refresh_token` only from the cookie (never the body, query or a header), ' +
        'checks it and that the user is still active, then sets both cookies again: access ' +
        '15 min, refresh 30 days from now. Stateless: the previous refresh token is not ' +
        'revoked and stays valid until it expires.',
    }),
    ApiNoContentResponse({
      description: 'A new pair: both cookies are set',
      headers: PAIR_SET_COOKIE,
    }),
    ApiUnauthorizedResponse({
      type: ErrorResponseDto,
      description:
        'Missing, malformed, expired or wrong-type token, or the user is missing or not active ' +
        '(one answer for all); cookies are left as they are',
      example: errorExample(new InvalidSessionException()),
    }),
    ApiTooManyRequests(ThrottlerName.Refresh, { description: 'Per-IP rate limit exceeded' }),
    tokensUnavailable(
      'Database unavailable or tokens could not be signed; no cookie is set, ' +
        'so the current refresh cookie can be retried',
    ),
  );

/** OpenAPI for `POST /auth/logout`. */
export const ApiLogoutDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Log out: clear both auth cookies',
      description:
        '204 with or without cookies. Stateless: a copy of the refresh token on ' +
        'another device keeps working until it expires.',
    }),
    ApiNoContentResponse({
      description: 'Both cookies are cleared',
      headers: {
        'Set-Cookie': {
          description:
            'Expired `access_token` and `refresh_token` (`Max-Age=0`) with the same Path, ' +
            'Secure and SameSite as when they were set',
          schema: { type: 'string' },
        },
      },
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER, { description: 'Global per-IP rate limit exceeded' }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Rate-limit store unavailable',
      examples: { limits: LIMITS_UNAVAILABLE_EXAMPLE },
    }),
  );
