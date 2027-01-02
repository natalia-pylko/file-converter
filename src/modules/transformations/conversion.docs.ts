import { applyDecorators, type HttpException, type Type } from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiGatewayTimeoutResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  type ApiResponseExamples,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';

import {
  ErrorResponseDto,
  errorExample,
  LIMITS_UNAVAILABLE_EXAMPLE,
} from '@/core/http/errors/error-response.dto';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER } from '@/core/throttler/use-throttler.decorator';

import {
  ConversionBusyException,
  ConversionLimitException,
  ConversionTimeoutException,
  HistoryUnavailableException,
  TempAreaUnavailableException,
} from './transformations.exceptions';

interface ConversionDocs {
  /** Description of the field `file`. */
  file: string;
  targets: readonly string[];
  contentTypes: readonly string[];
  /** Schemas of the form fields that only this route has. */
  fields?: Record<string, { type: string; description: string; example?: string }>;
  /** Further 503 examples. */
  unavailable?: Record<string, ApiResponseExamples>;
}

const FILE = { schema: { type: 'string', format: 'binary' } };

export const conversionExample = (
  summary: string,
  exception: HttpException,
): ApiResponseExamples => ({ summary, value: errorExample(exception) });
const example = conversionExample;

/** What every conversion route has in common: the form, the file, 429, 503 and 504. */
export const ApiConversion = ({
  file,
  targets,
  contentTypes,
  fields = {},
  unavailable = {},
}: ConversionDocs): MethodDecorator =>
  applyDecorators(
    ApiHeader({
      name: 'X-CSRF-Protection',
      required: false,
      description: 'Must be `1` when the request comes from another trusted origin',
      schema: { type: 'string', enum: ['1'] },
    }),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file', 'targetFormat'],
        properties: {
          file: {
            type: 'string',
            format: 'binary',
            description: file,
          },
          targetFormat: { type: 'string', enum: [...targets] },
          ...fields,
          save: {
            type: 'string',
            enum: ['true', 'false'],
            description: 'Also keep the result for later download: see `X-Save-Status`',
          },
        },
        additionalProperties: false,
      },
    }),
    ApiOkResponse({
      description: 'The converted file',
      content: Object.fromEntries(
        contentTypes.map((contentType) => [contentType.split(';')[0], FILE]),
      ),
      headers: {
        'Content-Disposition': {
          description: 'attachment; filename="converted.<extension>"',
          schema: { type: 'string' },
        },
        'X-Transformation-Id': {
          description: 'Id of the history record',
          schema: { type: 'string', format: 'uuid' },
        },
        'X-Save-Status': {
          description:
            '`pending`: the result is being saved; `error`: it was not saved; `not_requested`: no `save`',
          schema: { type: 'string', enum: ['not_requested', 'pending', 'error'] },
        },
      },
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER, {
      description:
        'Rate limit exceeded, or this user already runs the maximum number of conversions',
      examples: { limit: example('Conversions in progress', new ConversionLimitException()) },
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Too many conversions, or the disk, the history or the limit store is down',
      examples: {
        busy: example('The queue is full', new ConversionBusyException()),
        tempArea: example('Temporary area unavailable', new TempAreaUnavailableException()),
        history: example('History unavailable', new HistoryUnavailableException()),
        ...unavailable,
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
    ApiGatewayTimeoutResponse({
      type: ErrorResponseDto,
      description: 'The conversion did not finish in time',
      example: errorExample(new ConversionTimeoutException()),
    }),
  );

export const ApiConversionFormats = (direction: Type): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'List the supported directions (transformations@convert)',
      description: 'Built from the registered converters.',
    }),
    ApiOkResponse({ type: direction, isArray: true }),
    ApiTooManyRequests(GLOBAL_THROTTLER),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Rate-limit store unavailable (access-check outages: see the guard)',
      examples: { limits: LIMITS_UNAVAILABLE_EXAMPLE },
    }),
  );
