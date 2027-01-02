import { BadRequestException, HttpException } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiNotFoundResponse } from '@nestjs/swagger';

import { ErrorResponseDto, errorExample } from '@/core/http/errors/error-response.dto';

import { RBAC_NAME_MESSAGE } from './rbac-admin.constants';

// Shared responses of the admin RBAC routes; each controller's *.docs.ts combines them.

const example = (summary: string, exception: HttpException) => ({
  summary,
  value: errorExample(exception),
});

/** 400: a malformed path id always; a body validation example unless the route has no body (null). */
export const ApiRbacBadRequest = (
  extra: Record<string, ReturnType<typeof example>> = {},
  validation: string | null = `name ${RBAC_NAME_MESSAGE}`,
) =>
  ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid id, name, description or body',
    examples: {
      ...(validation === null
        ? {}
        : { validation: example('Validation failed', new BadRequestException([validation])) }),
      // ParseUUIDPipe answers with a string message, the ValidationPipe with an array.
      malformedId: example(
        'Malformed id in the path',
        new BadRequestException('Validation failed (uuid is expected)'),
      ),
      ...extra,
    },
  });

/** 404 only after rbac@manage passed: without it the guard answers 403 first. */
export const ApiRbacNotFound = (exceptions: Record<string, HttpException>) =>
  ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'An entity of the operation does not exist',
    examples: Object.fromEntries(
      Object.entries(exceptions).map(([key, exception]) => [key, example(key, exception)]),
    ),
  });

export const ApiRbacConflict = (exceptions: Record<string, HttpException>) =>
  ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'Name taken, entity in use, the user is being deleted, or the change would leave no RBAC administrator',
    examples: Object.fromEntries(
      Object.entries(exceptions).map(([key, exception]) => [key, example(key, exception)]),
    ),
  });
export { example as rbacErrorExample };
