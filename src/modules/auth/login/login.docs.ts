import { BadRequestException, applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNoContentResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import {
  DATABASE_UNAVAILABLE_EXAMPLE,
  ErrorResponseDto,
  errorExample,
} from '@/core/http/error-response.dto';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER, ThrottlerName } from '@/core/throttler/use-throttler.decorator';
import {
  InvalidCredentialsException,
  InvalidSessionException,
  TokenSigningFailedException,
  TooManyLoginFailuresException,
} from '@/modules/auth/auth.exceptions';
import { INVALID_EMAIL_MESSAGE } from '@/modules/auth/registration/dto/register.dto';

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
        '`invalid_credentials` for an unknown email, a wrong password or an inactive account.',
    }),
    ApiNoContentResponse({
      description: 'Logged in: both cookies are set',
      headers: PAIR_SET_COOKIE,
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
      description: '5 failed logins for this email from this IP in 15 minutes, or the per-IP limit',
      examples: {
        failures: {
          summary: '5 failures for this email + IP (see Retry-After)',
          value: errorExample(new TooManyLoginFailuresException()),
        },
      },
      headers: {
        'Retry-After': {
          description:
            'Seconds until this email may be tried again from this IP, ' +
            'or until this IP may call the API again (global rate limit)',
          schema: { type: 'integer' },
        },
      },
    }),
    tokensUnavailable('Database unavailable or tokens could not be signed; no cookie is set'),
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
  );
