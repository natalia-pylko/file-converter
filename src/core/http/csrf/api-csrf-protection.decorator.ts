import { applyDecorators } from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';

import { ApiCsrfHeader } from './api-csrf-header.decorator';
import { CsrfRejectedException } from './csrf-rejected.exception';
import { ErrorResponseDto, errorExample } from '../errors/error-response.dto';

/** On a controller class: documents the CSRF check of every state-changing route in it. */
export const ApiCsrfProtection = (): ClassDecorator & MethodDecorator =>
  applyDecorators(
    ApiCsrfHeader(),
    ApiForbiddenResponse({
      type: ErrorResponseDto,
      description: 'Untrusted Origin, or a cross-origin request without `X-CSRF-Protection: 1`',
      example: errorExample(new CsrfRejectedException()),
    }),
  );
