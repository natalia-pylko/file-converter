import { applyDecorators, BadRequestException } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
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
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER, ThrottlerName } from '@/core/throttler/use-throttler.decorator';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';

import { USER_ID_MESSAGE } from '@/core/validation/user-id-param.dto';
import { UserNotFoundException } from '../users.exceptions';
import { deletionKeyMessage } from './deletion-key.pipe';
import {
  DeletionInconsistentException,
  DeletionNotFoundException,
  DeletionNotReadyException,
  DeletionUnavailableException,
  IdempotencyKeyConflictException,
  SelfConfirmationRequiredException,
  SelfReceiptRequiredException,
} from './deletion.exceptions';
import { DeletionAcceptedDto } from './dto/deletion-accepted.dto';
import { DeletionStatusDto } from './dto/deletion-status.dto';

export const ApiDeleteUserDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Delete someone else’s account (users@delete and users@delete_any)',
      description:
        'Accepts a deletion job: at once the account becomes `deleting`, loses its roles and ' +
        'sessions; files and personal data are erased later. A repeat for the same user returns the ' +
        'existing job (a `failed` one is queued again). Order: valid session → CSRF → ' +
        '`users@delete` (403) → userId and key format (400) → own id (403) → `users@delete_any` ' +
        '(403, even for an id that does not exist) → key used for another user (409) → lookup (404) ' +
        '→ last active RBAC admin (409).',
    }),
    // Not @ApiCsrfProtection(): its 403 would replace the guard's 403 examples in the document.
    ApiHeader({
      name: 'X-CSRF-Protection',
      required: false,
      description: 'Must be `1` when the request comes from another trusted origin',
      schema: { type: 'string', enum: ['1'] },
    }),
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      description: 'Chosen by the client, becomes the job id; reuse it to retry',
      schema: { type: 'string', pattern: '^[0-9a-f]{32}$' },
    }),
    ApiAcceptedResponse({ type: DeletionAcceptedDto }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Malformed userId; missing, repeated or malformed Idempotency-Key',
      examples: {
        idempotencyKey: {
          summary: 'Bad Idempotency-Key',
          value: errorExample(new BadRequestException([deletionKeyMessage('Idempotency-Key')])),
        },
        malformedId: {
          summary: 'Malformed userId',
          value: errorExample(new BadRequestException([USER_ID_MESSAGE])),
        },
      },
    }),
    ApiForbiddenResponse({
      examples: {
        selfConfirmation: {
          summary: 'Own account',
          value: errorExample(new SelfConfirmationRequiredException()),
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
      description: 'The key belongs to another user’s job, or no active RBAC admin would remain',
      examples: {
        keyConflict: {
          summary: 'Key used for another user',
          value: errorExample(new IdempotencyKeyConflictException()),
        },
        lastManager: {
          summary: 'Last active RBAC admin',
          value: errorExample(new LastRbacManagerException()),
        },
      },
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'The deletion failed (the outcome may be unknown, a retry with the same key is safe), the ' +
        'user’s deletion state is inconsistent, some user data has no eraser (nothing is ' +
        'written), or the rate-limit store is unavailable ' +
        '(access-check outages: see the guard)',
      examples: {
        failed: {
          summary: 'Outcome may be unknown, retry with the same key',
          value: errorExample(new DeletionUnavailableException()),
        },
        inconsistent: {
          summary: 'Marked for deletion without a job',
          value: errorExample(new DeletionInconsistentException()),
        },
        notReady: {
          summary: 'Some user data has no eraser',
          value: errorExample(new DeletionNotReadyException()),
        },
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
  );

export const ApiDeletionStatusDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'State of an account deletion (Deletion-Receipt, or an admin session)',
      description:
        'With `Deletion-Receipt` the header replaces the session: cookies are not read, there is ' +
        'no fallback to them, and a wrong or foreign receipt is a 404. Without it: valid session ' +
        '→ `users@delete` → userId format (400) → own id (403) → `users@delete_any` (403) → ' +
        'job (404).',
    }),
    ApiOkResponse({ type: DeletionStatusDto }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Malformed userId; repeated or malformed Deletion-Receipt',
      examples: {
        deletionReceipt: {
          summary: 'Bad Deletion-Receipt',
          value: errorExample(new BadRequestException([deletionKeyMessage('Deletion-Receipt')])),
        },
        malformedId: {
          summary: 'Malformed userId',
          value: errorExample(new BadRequestException([USER_ID_MESSAGE])),
        },
      },
    }),
    ApiForbiddenResponse({
      examples: {
        selfReceipt: {
          summary: 'Own account needs the receipt',
          value: errorExample(new SelfReceiptRequiredException()),
        },
      },
    }),
    ApiNotFoundResponse({
      type: ErrorResponseDto,
      description: 'No such job; an unknown and a foreign receipt answer the same',
      example: errorExample(new DeletionNotFoundException()),
    }),
    ApiTooManyRequests(ThrottlerName.DeletionStatus),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'The lookup failed, the user’s deletion state is inconsistent (admin only), or the ' +
        'rate-limit store is unavailable (access-check outages: see the guard)',
      examples: {
        failed: {
          summary: 'Lookup failed, retry later',
          value: errorExample(new DeletionUnavailableException()),
        },
        inconsistent: {
          summary: 'Marked for deletion without a job',
          value: errorExample(new DeletionInconsistentException()),
        },
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
  );
