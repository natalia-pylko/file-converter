import { applyDecorators } from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';

import { ErrorResponseDto, errorExample } from '@/core/http/errors/error-response.dto';
import { ApiCsrfHeader } from '@/core/http/csrf/api-csrf-header.decorator';
import { OwnershipDeniedException } from '@/modules/authorization/authorization.exceptions';

/** Self-only routes: CSRF header and the 403 for someone else's userId. */
export const ApiSelfOnly = (adminAlternative: 'DELETE' | 'PATCH'): MethodDecorator =>
  applyDecorators(
    ApiCsrfHeader(),
    ApiForbiddenResponse({
      type: ErrorResponseDto,
      description: `Only for your own userId, checked before any lookup; an admin uses ${adminAlternative}`,
      examples: {
        ownershipDenied: {
          summary: 'Someone else’s userId',
          value: errorExample(new OwnershipDeniedException()),
        },
      },
    }),
  );
