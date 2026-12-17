import { applyDecorators } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiHeader,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CsrfRejectedException } from '@/core/http/csrf/csrf-rejected.exception';
import {
  DATABASE_UNAVAILABLE_EXAMPLE,
  ErrorResponseDto,
  errorExample,
} from '@/core/http/errors/error-response.dto';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { AUTH_COOKIE_NAMES } from '@/modules/auth/tokens/auth-cookies';

import {
  AuthorizationUnavailableException,
  PermissionDeniedException,
  ReceiptRequiredException,
} from './authorization.exceptions';

/**
 * Responses of the guard chain on every protected route. Swagger merges `examples` of one
 * status, so a route's own 503 (e.g. `limits`) is added next to these, not instead of them.
 */
export const ApiProtectedRouteDocs = (): MethodDecorator =>
  applyDecorators(
    ApiCookieAuth(AUTH_COOKIE_NAMES.access),
    ApiUnauthorizedResponse({
      type: ErrorResponseDto,
      description:
        'Missing, expired or invalid access cookie, or the user is not active. Client: only this ' +
        '401 `invalid_session` triggers POST /auth/refresh; one refresh for all parallel 401s, ' +
        'then one retry of each request; if refresh fails, log in again. 403 and 503 never ' +
        'trigger a refresh.',
      example: errorExample(new InvalidSessionException()),
    }),
    ApiForbiddenResponse({
      type: ErrorResponseDto,
      description:
        'No right for this operation, or an untrusted Origin / cross-origin request without ' +
        '`X-CSRF-Protection: 1`. Do not refresh: a new token gives the same answer.',
      examples: {
        permissionDenied: {
          summary: 'No right for this operation',
          value: errorExample(new PermissionDeniedException()),
        },
        csrfRejected: {
          summary: 'Cross-origin request rejected',
          value: errorExample(new CsrfRejectedException()),
        },
      },
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Access cannot be checked right now; retry later, do not refresh',
      examples: {
        authorizationUnavailable: {
          summary: 'Access check unavailable',
          value: errorExample(new AuthorizationUnavailableException()),
        },
        database: DATABASE_UNAVAILABLE_EXAMPLE,
      },
    }),
  );

/** With a permission the header is optional; receipt-only it is required and has no cookie security. */
export const ApiReceiptHeader = (
  header: string,
  { withPermission }: { withPermission: boolean },
): MethodDecorator =>
  withPermission
    ? ApiHeader({
        name: header,
        required: false,
        description:
          'Receipt for this operation. With it the access cookie is not needed; without it the ' +
          'access cookie and the right apply',
        schema: { type: 'string' },
      })
    : applyDecorators(
        ApiHeader({
          name: header,
          required: true,
          description: 'Receipt for this operation; the handler validates it',
          schema: { type: 'string' },
        }),
        ApiUnauthorizedResponse({
          type: ErrorResponseDto,
          description: `The ${header} header is missing. Not \`invalid_session\`: do not refresh`,
          example: errorExample(new ReceiptRequiredException()),
        }),
        ApiForbiddenResponse({
          type: ErrorResponseDto,
          description: 'Cross-origin request without a trusted Origin and `X-CSRF-Protection: 1`',
          example: errorExample(new CsrfRejectedException()),
        }),
        ApiServiceUnavailableResponse({
          type: ErrorResponseDto,
          description: 'Route access is misconfigured',
          example: errorExample(new AuthorizationUnavailableException()),
        }),
      );
