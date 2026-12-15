import { applyDecorators } from '@nestjs/common';
import { ApiForbiddenResponse, ApiHeader } from '@nestjs/swagger';

import { CsrfRejectedException } from './csrf-rejected.exception';
import { ErrorResponseDto, errorExample } from '../errors/error-response.dto';

/** On a controller class: documents the CSRF check of every state-changing route in it. */
export const ApiCsrfProtection = (): ClassDecorator & MethodDecorator =>
  applyDecorators(
    ApiHeader({
      name: 'X-CSRF-Protection',
      required: false,
      description: 'Must be `1` when the request comes from another trusted origin',
      schema: { type: 'string', enum: ['1'] },
    }),
    ApiForbiddenResponse({
      type: ErrorResponseDto,
      description: 'Untrusted Origin, or a cross-origin request without `X-CSRF-Protection: 1`',
      example: errorExample(new CsrfRejectedException()),
    }),
  );
