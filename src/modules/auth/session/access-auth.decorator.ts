import { UseGuards, applyDecorators } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import {
  DATABASE_UNAVAILABLE_EXAMPLE,
  ErrorResponseDto,
  errorExample,
} from '@/core/http/error-response.dto';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { AUTH_COOKIE_NAMES } from '@/modules/auth/tokens/auth-cookies';

import { AccessTokenGuard } from './access-token.guard';

/** Guard and its OpenAPI together, so a protected route never misses the 401. */
export const AccessAuth = (): MethodDecorator & ClassDecorator =>
  applyDecorators(
    UseGuards(AccessTokenGuard),
    ApiCookieAuth(AUTH_COOKIE_NAMES.access),
    ApiUnauthorizedResponse({
      type: ErrorResponseDto,
      description:
        'Missing, invalid, expired or wrong-type access token, or the user is missing or not ' +
        'active (one answer for all); refresh the pair and retry once',
      example: errorExample(new InvalidSessionException()),
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Database unavailable',
      example: DATABASE_UNAVAILABLE_EXAMPLE.value,
    }),
  );
