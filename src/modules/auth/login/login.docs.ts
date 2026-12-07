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
import { ThrottlerName } from '@/core/throttler/use-throttler.decorator';
import {
  InvalidCredentialsException,
  TokenSigningFailedException,
  TooManyLoginFailuresException,
} from '@/modules/auth/auth.exceptions';
import { INVALID_EMAIL_MESSAGE } from '@/modules/auth/registration/dto/register.dto';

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
    ApiNoContentResponse({ description: 'Logged in: both cookies are set' }),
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
          description: 'Seconds until this email may be tried again from this IP',
          schema: { type: 'integer' },
        },
      },
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Database unavailable or tokens could not be signed; no cookie is set',
      examples: {
        tokens: {
          summary: 'Signing failed',
          value: errorExample(new TokenSigningFailedException()),
        },
        database: DATABASE_UNAVAILABLE_EXAMPLE,
      },
    }),
  );
