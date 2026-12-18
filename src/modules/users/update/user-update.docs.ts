import { applyDecorators, BadRequestException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';

import {
  ErrorResponseDto,
  errorExample,
  LIMITS_UNAVAILABLE_EXAMPLE,
} from '@/core/http/errors/error-response.dto';
import { INVALID_EMAIL_MESSAGE } from '@/core/validation/email.constants';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER } from '@/core/throttler/use-throttler.decorator';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';

import { USER_ID_MESSAGE } from '../common/dto/user-id-param.dto';
import { SafeProfileDto } from '../common/safe-profile.dto';
import {
  EmailTakenException,
  UserNotEditableException,
  UserNotFoundException,
} from '../users.exceptions';
import { DISPLAY_NAME_MESSAGE } from './display-name.decorator';
import { UPDATE_USER_EMPTY_MESSAGE } from './dto/update-user-body.pipe';
import { STATUS_MESSAGE, UpdateUserDto } from './dto/update-user.dto';
import { UserUpdateRateLimitedException } from './user-update.exceptions';

const ORDER =
  'Order: valid session → CSRF → `users@update` (403) → someone else’s id, or `email`/`status` in ' +
  'the body (even for yourself), also needs `users@update_any` (403, even for an id that does not ' +
  'exist) → per-user change limit (429) → lookup (404) → state of the target (409).';

export const ApiUpdateUserDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary:
        'Change a user profile (users@update; someone else’s, email or status: users@update_any)',
      description:
        `Send 1-3 fields. Values equal to the current ones change nothing (200, same updatedAt). ` +
        `status=blocked ends the user’s sessions and is refused if it leaves no active RBAC admin. ${ORDER}`,
    }),
    // Not @ApiCsrfProtection(): its 403 would replace the guard's 403 examples in the document.
    ApiHeader({
      name: 'X-CSRF-Protection',
      required: false,
      description: 'Must be `1` when the request comes from another trusted origin',
      schema: { type: 'string', enum: ['1'] },
    }),
    ApiBody({ type: UpdateUserDto }),
    ApiOkResponse({ type: SafeProfileDto }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description:
        'Malformed userId or JSON (incl. a repeated key); empty body, unknown field, more than three ' +
        'fields; invalid displayName, email or status',
      examples: {
        emptyBody: {
          summary: 'No field to change',
          value: errorExample(new BadRequestException([UPDATE_USER_EMPTY_MESSAGE])),
        },
        unknownField: {
          summary: 'A field that cannot be changed here',
          value: errorExample(new BadRequestException(['property password is not allowed'])),
        },
        displayName: {
          summary: 'Invalid display name',
          value: errorExample(new BadRequestException([DISPLAY_NAME_MESSAGE])),
        },
        email: {
          summary: 'Invalid email',
          value: errorExample(new BadRequestException([INVALID_EMAIL_MESSAGE])),
        },
        status: {
          summary: 'Status other than active or blocked',
          value: errorExample(new BadRequestException([STATUS_MESSAGE])),
        },
        malformedId: {
          summary: 'Malformed userId',
          value: errorExample(new BadRequestException([USER_ID_MESSAGE])),
        },
      },
    }),
    ApiNotFoundResponse({
      type: ErrorResponseDto,
      description: 'No such user (only after the actor passed every access check)',
      example: errorExample(new UserNotFoundException()),
    }),
    ApiConflictResponse({
      type: ErrorResponseDto,
      description:
        'Email taken by another user; target is pending, deleting or deleted; blocking would leave ' +
        'no active RBAC admin',
      examples: {
        emailTaken: { summary: 'Email taken', value: errorExample(new EmailTakenException()) },
        notEditable: {
          summary: 'Target cannot be edited now',
          value: errorExample(new UserNotEditableException()),
        },
        lastManager: {
          summary: 'Last active RBAC admin',
          value: errorExample(new LastRbacManagerException()),
        },
      },
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER, {
      description:
        'Per-IP limit, or more than 30 change requests by this user in an hour (every admitted request counts, also a no-op)',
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
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'Rate-limit store unavailable (database and access-check outages: see the guard)',
      examples: { limits: LIMITS_UNAVAILABLE_EXAMPLE },
    }),
  );
