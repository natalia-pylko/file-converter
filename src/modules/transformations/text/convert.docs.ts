import { applyDecorators, type HttpException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiGatewayTimeoutResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  type ApiResponseExamples,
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

import {
  BinaryContentException,
  ConversionBusyException,
  ConversionTimeoutException,
  DocumentTooComplexException,
  HistoryUnavailableException,
  InvalidConversionRequestException,
  InvalidEncodingException,
  InvalidSyntaxException,
  ResultTooLargeException,
  SourceFileTooLargeException,
  TempAreaUnavailableException,
  UnsupportedFormatException,
  UnsupportedStructureException,
} from '../transformations.exceptions';
import { ConvertDirectionDto } from './dto/convert-direction.dto';
import { TEXT_FORMATS } from './formats/text-format.constants';
import { TEXT_OUTPUTS } from './text-output.constants';

const example = (summary: string, exception: HttpException): ApiResponseExamples => ({
  summary,
  value: errorExample(exception),
});

const RULES = [
  'CSV: the first row is the header; names are unique and not empty; values stay strings (`001` is not a number).',
  'JSON/YAML → CSV: an array of flat objects with the same keys; `null` becomes an empty string.',
  'CSV ↔ XML: `<rows><row><field name="column">value</field></row></rows>`.',
  'XML ↔ JSON/YAML: an attribute is `@name`, text is `#text`, repeated elements are an array; ' +
    'the document has one root key. DTD and custom YAML tags are refused.',
  'Input and output are UTF-8. Integers beyond 2^53, NaN and Infinity are refused, not rounded.',
].join('\n- ');

const FILE = { schema: { type: 'string', format: 'binary' } };
const mediaTypeOf = (contentType: string) => contentType.split(';')[0];

export const ApiConvertDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Convert a text file between CSV, JSON, XML and YAML (transformations@convert)',
      description:
        'The extension declares the source format. By default a file is at most 10 MiB, the result at ' +
        'most 50 MiB, the conversion takes at most 30 seconds including the time in the queue.' +
        `\n\n- ${RULES}\n\n` +
        'Order: valid session → CSRF → `transformations@convert` (403, the file is not read) → form, ' +
        'format and size → conversion → history → file.',
    }),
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
            description: 'One .csv, .json, .xml, .yaml or .yml file',
          },
          targetFormat: { type: 'string', enum: [...TEXT_FORMATS] },
          save: {
            type: 'string',
            enum: ['true', 'false'],
            description: 'Accepted, but nothing is stored yet: see `X-Save-Status`',
          },
        },
        additionalProperties: false,
      },
    }),
    ApiOkResponse({
      description: 'The converted file',
      content: Object.fromEntries(
        TEXT_FORMATS.map((format) => [mediaTypeOf(TEXT_OUTPUTS[format].contentType), FILE]),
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
          description: 'Always `not_requested` until results can be stored',
          schema: { type: 'string', enum: ['not_requested'] },
        },
      },
    }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Wrong form, or a document that cannot be read or represented in the target',
      examples: {
        request: example('Wrong form or an empty file', new InvalidConversionRequestException()),
        encoding: example('Not UTF-8', new InvalidEncodingException()),
        syntax: example('Not a valid document', new InvalidSyntaxException()),
        structure: example('Does not fit the target', new UnsupportedStructureException()),
      },
    }),
    ApiPayloadTooLargeResponse({
      type: ErrorResponseDto,
      description: 'The file, its result or its structure is over a limit',
      examples: {
        file: example('The file is too large', new SourceFileTooLargeException()),
        result: example('The result is too large', new ResultTooLargeException()),
        complexity: example('Nested too deeply', new DocumentTooComplexException()),
      },
    }),
    ApiUnsupportedMediaTypeResponse({
      type: ErrorResponseDto,
      description: 'Unknown source or target, the same format twice, a foreign MIME type',
      examples: {
        format: example('Format not supported', new UnsupportedFormatException()),
        binary: example('Binary content', new BinaryContentException()),
      },
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Too many conversions, or the disk, the history or the limit store is down',
      examples: {
        busy: example('The queue is full', new ConversionBusyException()),
        tempArea: example('Temporary area unavailable', new TempAreaUnavailableException()),
        history: example('History unavailable', new HistoryUnavailableException()),
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
      },
    }),
    ApiGatewayTimeoutResponse({
      type: ErrorResponseDto,
      description: 'The conversion did not finish in time',
      example: errorExample(new ConversionTimeoutException()),
    }),
  );

export const ApiConvertFormatsDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'List the supported directions (transformations@convert)',
      description: 'Built from the registered converters.',
    }),
    ApiOkResponse({ type: ConvertDirectionDto, isArray: true }),
    ApiTooManyRequests(GLOBAL_THROTTLER),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Rate-limit store unavailable (access-check outages: see the guard)',
      examples: { limits: LIMITS_UNAVAILABLE_EXAMPLE },
    }),
  );
