import { applyDecorators, BadRequestException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiNoContentResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';

import {
  ErrorResponseDto,
  errorExample,
  LIMITS_UNAVAILABLE_EXAMPLE,
} from '@/core/http/errors/error-response.dto';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER } from '@/core/throttler/use-throttler.decorator';

import { USER_ID_MESSAGE } from '@/core/validation/user-id-param.dto';
import { SafeProfileDto } from '../common/safe-profile.dto';
import { UserUpdateRateLimitedException } from '../update/user-update.exceptions';
import { UserNotEditableException, UserNotFoundException } from '../users.exceptions';
import {
  InvalidPhotoException,
  PhotoStorageUnavailableException,
  PhotoTooLargeException,
  UnsupportedPhotoTypeException,
} from './user-photo.exceptions';

const ORDER =
  'Order: valid session → CSRF → `users@update` (403) → someone else’s id also needs ' +
  '`users@update_any` (403, even for an id that does not exist) → per-user change limit, shared ' +
  'with PATCH (429) → lookup (404) → state of the target (409).';

/** What both photo routes share: CSRF header, 404, 409, the change limit. */
const ApiPhotoChangeCommonDocs = (): MethodDecorator =>
  applyDecorators(
    // Not @ApiCsrfProtection(): its 403 would replace the guard's 403 examples in the document.
    ApiHeader({
      name: 'X-CSRF-Protection',
      required: false,
      description: 'Must be `1` when the request comes from another trusted origin',
      schema: { type: 'string', enum: ['1'] },
    }),
    ApiNotFoundResponse({
      type: ErrorResponseDto,
      description: 'No such user (only after the actor passed every access check)',
      example: errorExample(new UserNotFoundException()),
    }),
    ApiConflictResponse({
      type: ErrorResponseDto,
      description: 'Target is pending, deleting or deleted',
      example: errorExample(new UserNotEditableException()),
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER, {
      description:
        'Per-IP limit, or more than 30 change requests (PATCH and photo) by this user in an hour',
      examples: {
        userUpdateLimit: {
          summary: 'Per-user change limit',
          value: errorExample(new UserUpdateRateLimitedException(600)),
        },
      },
      headers: {
        'Retry-After': {
          description: 'Seconds until the next request is allowed',
          schema: { type: 'integer' },
        },
      },
    }),
  );

export const ApiReplacePhotoDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Upload or replace a profile photo (users@update; someone else’s: users@update_any)',
      description:
        'One JPEG, PNG or WebP of at most 5 MiB in the field `file`, 64x64 to 4096x4096 pixels, not ' +
        'animated. The server applies EXIF orientation, fits it into 1024x1024 and stores a new WebP ' +
        `without metadata; the old photo is removed in the background. ${ORDER}`,
    }),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: { file: { type: 'string', format: 'binary' } },
        additionalProperties: false,
      },
    }),
    ApiPhotoChangeCommonDocs(),
    ApiOkResponse({ type: SafeProfileDto, description: 'The profile with the new `photoUrl`' }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description:
        'Malformed userId or multipart; no file, another field, a second file; corrupt, animated, ' +
        'too small or too large image, or one that does not fit 2 MiB as WebP',
      example: errorExample(new InvalidPhotoException()),
    }),
    ApiPayloadTooLargeResponse({
      type: ErrorResponseDto,
      description: 'The file is over 5 MiB',
      example: errorExample(new PhotoTooLargeException()),
    }),
    ApiUnsupportedMediaTypeResponse({
      type: ErrorResponseDto,
      description: 'Not JPEG, PNG or WebP, or the declared type does not match the content',
      example: errorExample(new UnsupportedPhotoTypeException()),
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'Photo storage or rate-limit store unavailable; the profile is unchanged (database and ' +
        'access-check outages: see the guard)',
      examples: {
        storage: {
          summary: 'Photo storage unavailable',
          value: errorExample(new PhotoStorageUnavailableException()),
        },
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
  );

export const ApiClearPhotoDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Remove a profile photo (users@update; someone else’s: users@update_any)',
      description:
        'The profile stops pointing to the photo at once; the stored object is removed in the ' +
        `background. No photo: 204 without a change (same updatedAt). ${ORDER}`,
    }),
    ApiPhotoChangeCommonDocs(),
    ApiNoContentResponse({ description: 'The photo is removed from the profile (no body)' }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Malformed userId',
      example: errorExample(new BadRequestException([USER_ID_MESSAGE])),
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'Rate-limit store unavailable (database and access-check outages: see the guard). ' +
        'The photo storage is not needed here.',
      examples: { limits: LIMITS_UNAVAILABLE_EXAMPLE },
    }),
  );
