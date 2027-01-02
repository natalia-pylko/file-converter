import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';

import { ErrorResponseDto } from '@/core/http/errors/error-response.dto';

import { ApiConversion, ApiConversionFormats, conversionExample } from '../conversion.docs';
import {
  BinaryContentException,
  DocumentTooComplexException,
  InvalidConversionRequestException,
  InvalidEncodingException,
  InvalidSyntaxException,
  ResultTooLargeException,
  SourceFileTooLargeException,
  UnsupportedFormatException,
  UnsupportedStructureException,
} from '../transformations.exceptions';
import { ConvertDirectionDto } from './dto/convert-direction.dto';
import { TEXT_FORMATS } from './formats/text-format.constants';
import { TEXT_OUTPUTS } from './text-output.constants';

const RULES = [
  'CSV: the first row is the header; names are unique and not empty; values stay strings (`001` is not a number).',
  'JSON/YAML → CSV: an array of flat objects with the same keys; `null` becomes an empty string.',
  'CSV ↔ XML: `<rows><row><field name="column">value</field></row></rows>`.',
  'XML ↔ JSON/YAML: an attribute is `@name`, text is `#text`, repeated elements are an array; ' +
    'the document has one root key. DTD and custom YAML tags are refused.',
  'Input and output are UTF-8. Integers beyond 2^53, NaN and Infinity are refused, not rounded.',
].join('\n- ');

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
    ApiConversion({
      file: 'One .csv, .json, .xml, .yaml or .yml file',
      targets: TEXT_FORMATS,
      contentTypes: TEXT_FORMATS.map((format) => TEXT_OUTPUTS[format].contentType),
    }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Wrong form, or a document that cannot be read or represented in the target',
      examples: {
        request: conversionExample(
          'Wrong form or an empty file',
          new InvalidConversionRequestException(),
        ),
        encoding: conversionExample('Not UTF-8', new InvalidEncodingException()),
        syntax: conversionExample('Not a valid document', new InvalidSyntaxException()),
        structure: conversionExample(
          'Does not fit the target',
          new UnsupportedStructureException(),
        ),
      },
    }),
    ApiPayloadTooLargeResponse({
      type: ErrorResponseDto,
      description: 'The file, its result or its structure is over a limit',
      examples: {
        file: conversionExample('The file is too large', new SourceFileTooLargeException()),
        result: conversionExample('The result is too large', new ResultTooLargeException()),
        complexity: conversionExample('Nested too deeply', new DocumentTooComplexException()),
      },
    }),
    ApiUnsupportedMediaTypeResponse({
      type: ErrorResponseDto,
      description: 'Unknown source or target, the same format twice, a foreign MIME type',
      examples: {
        format: conversionExample('Format not supported', new UnsupportedFormatException()),
        binary: conversionExample('Binary content', new BinaryContentException()),
      },
    }),
  );

export const ApiConvertFormatsDocs = (): MethodDecorator =>
  ApiConversionFormats(ConvertDirectionDto);
