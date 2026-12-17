import {
  ApiResponseCommonMetadata,
  ApiResponseExamples,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ThrottlerException } from '@nestjs/throttler';

import { ErrorResponseDto, errorExample } from '@/core/http/errors/error-response.dto';

import { GLOBAL_THROTTLER, ThrottlerName } from './use-throttler.decorator';

export interface TooManyRequestsDocs {
  description: string;
  /** 429s specific to the route; the per-IP rate limit example is added for every route. */
  examples?: Record<string, ApiResponseExamples>;
  /** Extra headers, or an override of the default `Retry-After-<name>` description. */
  headers?: ApiResponseCommonMetadata['headers'];
}

/**
 * The one 429 response of a route: the global limit (`Retry-After`) applies to every route,
 * a named one (`Retry-After-<name>`) only with `@UseThrottler(name)`.
 * One decorator per route: a second `@ApiTooManyRequestsResponse` would replace this one.
 */
export const ApiTooManyRequests = (
  name: ThrottlerName | typeof GLOBAL_THROTTLER,
  docs: TooManyRequestsDocs = { description: 'Rate limit exceeded' },
): MethodDecorator =>
  ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: docs.description,
    examples: {
      ...docs.examples,
      rateLimited: { summary: 'Per-IP rate limit', value: errorExample(new ThrottlerException()) },
    },
    headers: {
      // Same names as ThrottlerGuard sets: no suffix for the default throttler.
      'Retry-After': {
        description: 'Seconds until this IP may call the API again (global rate limit)',
        schema: { type: 'integer' },
      },
      ...(name !== GLOBAL_THROTTLER && {
        [`Retry-After-${name}`]: {
          description: `Seconds until this IP may call ${name} again (rate limit)`,
          schema: { type: 'integer' },
        },
      }),
      ...docs.headers,
    },
  });
