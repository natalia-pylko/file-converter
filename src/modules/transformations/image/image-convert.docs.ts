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
  AnimatedImageException,
  ContentMismatchException,
  ConverterUnavailableException,
  CorruptedImageException,
  InvalidConversionRequestException,
  InvalidOptionsException,
  ResultTooLargeException,
  SourceFileTooLargeException,
  UnsupportedDimensionsException,
  UnsafeSvgException,
  UnsupportedFormatException,
} from '../transformations.exceptions';
import { ImageDirectionDto } from './dto/image-direction.dto';
import { IMAGE_OUTPUTS, IMAGE_TARGETS } from './image-format.constants';

export const ApiImageConvertDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Convert an image between PNG and JPEG, or SVG to either (transformations@convert)',
      description:
        'The extension, the MIME type and the content must agree. By default a file is at most 10 MiB, ' +
        'the result at most 50 MiB, each side at most 4096 pixels; the conversion takes at most 30 ' +
        'seconds including the time in the queue.\n\n' +
        '- EXIF orientation is applied; the result has no EXIF, GPS or color profile.\n' +
        '- PNG → JPEG: transparent pixels take the color `background`.\n' +
        '- Animated PNG is refused.\n' +
        '- SVG: a DTD, processing instructions, scripts, event handlers and references other than ' +
        '`#id` are refused before rendering. The size is `width`/`height` of the request, else of the ' +
        'file (96 DPI), else 1024×1024.\n\n' +
        'Order: valid session → CSRF → `transformations@convert` (403, the file is not read) → form, ' +
        'format, size and options → conversion → history → file.',
    }),
    ApiConversion({
      file: 'One .png, .jpg, .jpeg or .svg file',
      targets: IMAGE_TARGETS,
      contentTypes: IMAGE_TARGETS.map((format) => IMAGE_OUTPUTS[format].contentType),
      fields: {
        options: {
          type: 'string',
          description:
            'A text field of at most 1024 bytes with JSON. For a JPEG result: `quality` (integer 1–100, by ' +
            'default 85) and `background` (`#RRGGBB`, by default `#ffffff`). For an SVG source: `width` ' +
            'and `height` (integers 1–4096; one of them keeps the proportions). Any other field is refused.',
          example: '{"quality":85,"background":"#ffffff"}',
        },
      },
      unavailable: {
        converter: conversionExample(
          'The converting process does not start',
          new ConverterUnavailableException(),
        ),
        crashed: conversionExample(
          'The converting process ended before its result',
          new ConverterUnavailableException(),
        ),
      },
    }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'Wrong form or options, or an image that cannot be converted',
      examples: {
        request: conversionExample(
          'Wrong form or an empty file',
          new InvalidConversionRequestException(),
        ),
        options: conversionExample('Wrong options', new InvalidOptionsException()),
        corrupted: conversionExample('Damaged image', new CorruptedImageException()),
        animated: conversionExample('Animated image', new AnimatedImageException()),
        dimensions: conversionExample('Too large a side', new UnsupportedDimensionsException()),
        unsafe: conversionExample('SVG with forbidden content', new UnsafeSvgException()),
      },
    }),
    ApiPayloadTooLargeResponse({
      type: ErrorResponseDto,
      description: 'The file or its result is over a limit',
      examples: {
        file: conversionExample('The file is too large', new SourceFileTooLargeException()),
        result: conversionExample('The result is too large', new ResultTooLargeException()),
      },
    }),
    ApiUnsupportedMediaTypeResponse({
      type: ErrorResponseDto,
      description: 'Unknown source or target, the same format twice, a foreign type or content',
      examples: {
        format: conversionExample('Format not supported', new UnsupportedFormatException()),
        content: conversionExample('Another format inside', new ContentMismatchException()),
      },
    }),
  );

export const ApiImageFormatsDocs = (): MethodDecorator => ApiConversionFormats(ImageDirectionDto);
