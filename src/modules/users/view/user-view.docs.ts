import { applyDecorators, BadRequestException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';

import {
  DATABASE_UNAVAILABLE_EXAMPLE,
  ErrorResponseDto,
  errorExample,
  LIMITS_UNAVAILABLE_EXAMPLE,
} from '@/core/http/errors/error-response.dto';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER } from '@/core/throttler/use-throttler.decorator';

import { SafeProfileDto } from '../common/safe-profile.dto';
import { UserNotFoundException } from '../users.exceptions';
import { USER_ID_MESSAGE } from '@/core/validation/user-id-param.dto';
import { PhotoStorageException, UserReadRateLimitedException } from './user-view.exceptions';

const ORDER =
  'Order: valid session → `users@read` (403) → someone else’s id also needs `users@read_any` (403, ' +
  'even for an id that does not exist) → per-user limit (429) → lookup (404). ' +
  'The malformed-id 400 comes after the access checks, like on every protected route.';

const badRequest = () =>
  ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'userId is not 1-128 characters of letters, digits, _ or -',
    examples: {
      malformedId: {
        summary: 'Malformed userId',
        value: errorExample(new BadRequestException([USER_ID_MESSAGE])),
      },
    },
  });

const notFound = (description: string) =>
  ApiNotFoundResponse({
    type: ErrorResponseDto,
    description,
    examples: {
      userNotFound: { summary: 'Not found', value: errorExample(new UserNotFoundException()) },
    },
  });

const tooManyRequests = () =>
  ApiTooManyRequests(GLOBAL_THROTTLER, {
    description: 'Per-IP or per-user read limit exceeded: 120 a minute for yourself, 60 for others',
    examples: {
      userReadLimit: {
        summary: 'Per-user read limit',
        value: errorExample(new UserReadRateLimitedException(30)),
      },
    },
    headers: {
      'Retry-After': {
        description: 'Seconds until the next request is allowed (per-IP or per-user limit)',
        schema: { type: 'integer' },
      },
    },
  });

export const ApiGetProfileDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Get a user profile (users@read; someone else’s also users@read_any)',
      description: `The same seven fields for yourself and for others. ${ORDER}`,
    }),
    ApiOkResponse({ type: SafeProfileDto }),
    badRequest(),
    notFound('No such user (only after the actor passed every access check)'),
    tooManyRequests(),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Database or rate-limit store unavailable',
      examples: { database: DATABASE_UNAVAILABLE_EXAMPLE, limits: LIMITS_UNAVAILABLE_EXAMPLE },
    }),
  );

export const ApiGetPhotoDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Get the profile photo (users@read; someone else’s also users@read_any)',
      description:
        `Normalized WebP, private cache for 5 minutes. 404 when there is no photo or the account is ` +
        `deleting/deleted. ${ORDER}`,
    }),
    ApiOkResponse({
      description: 'The photo (WebP)',
      content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } },
      headers: {
        'Cache-Control': { description: 'private, max-age=300', schema: { type: 'string' } },
        'X-Content-Type-Options': { description: 'nosniff', schema: { type: 'string' } },
      },
    }),
    badRequest(),
    notFound('No such user, no photo, or the account is deleting/deleted'),
    tooManyRequests(),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'Database, rate-limit store or photo storage unavailable, or the object is missing',
      examples: {
        database: DATABASE_UNAVAILABLE_EXAMPLE,
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
        photoUnavailable: {
          summary: 'Photo storage unavailable or object missing',
          value: errorExample(new PhotoStorageException()),
        },
      },
    }),
  );
