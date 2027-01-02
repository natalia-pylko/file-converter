import {
  BadRequestException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';

/** 400: broken multipart, a missing, repeated or unknown field, an empty file. */
export class InvalidConversionRequestException extends BadRequestException {
  constructor(cause?: unknown) {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'Send one non-empty file in the field "file", the field "targetFormat" and an optional "save" (true or false)',
        'convert_invalid_request',
      ),
      { cause },
    );
  }
}

/** 400: the document itself; the message never quotes it. */
export class InvalidEncodingException extends BadRequestException {
  constructor() {
    super(codedErrorBody(400, 'Bad Request', 'The file is not valid UTF-8', 'invalid_encoding'));
  }
}

export class InvalidSyntaxException extends BadRequestException {
  constructor() {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'The content is not a valid document of the format given by the file extension',
        'invalid_syntax',
      ),
    );
  }
}

export class UnsupportedStructureException extends BadRequestException {
  constructor() {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'The document cannot be represented in the target format',
        'unsupported_structure',
      ),
    );
  }
}

/** 400: `options` is not JSON of the known fields, or a field does not fit the target format. */
export class InvalidOptionsException extends BadRequestException {
  constructor() {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'The field "options" has an unknown, repeated or invalid parameter',
        'invalid_options',
      ),
    );
  }
}

export class CorruptedImageException extends BadRequestException {
  constructor() {
    super(
      codedErrorBody(400, 'Bad Request', 'The image is damaged or incomplete', 'corrupted_image'),
    );
  }
}

export class AnimatedImageException extends BadRequestException {
  constructor() {
    super(
      codedErrorBody(400, 'Bad Request', 'Animated images are not supported', 'animated_image'),
    );
  }
}

export class UnsupportedDimensionsException extends BadRequestException {
  constructor() {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'Each side of the image must be from 1 to 4096 pixels',
        'unsupported_dimensions',
      ),
    );
  }
}

/** 413: reading stopped at the limit of the source format. */
export class SourceFileTooLargeException extends PayloadTooLargeException {
  constructor() {
    super(
      codedErrorBody(413, 'Payload Too Large', 'The file is over the size limit', 'file_too_large'),
    );
  }
}

export class ResultTooLargeException extends PayloadTooLargeException {
  constructor() {
    super(
      codedErrorBody(
        413,
        'Payload Too Large',
        'The converted file would be over the size limit',
        'result_too_large',
      ),
    );
  }
}

export class DocumentTooComplexException extends PayloadTooLargeException {
  constructor() {
    super(
      codedErrorBody(
        413,
        'Payload Too Large',
        'The document is nested too deeply or takes too much memory',
        'document_too_complex',
      ),
    );
  }
}

/** 415: unknown extension or target, the same format twice, or a MIME type of another format. */
export class UnsupportedFormatException extends UnsupportedMediaTypeException {
  constructor() {
    super(
      codedErrorBody(
        415,
        'Unsupported Media Type',
        'This source file, its type or the target format is not supported',
        'format_unsupported',
      ),
    );
  }
}

export class BinaryContentException extends UnsupportedMediaTypeException {
  constructor() {
    super(
      codedErrorBody(
        415,
        'Unsupported Media Type',
        'The file has binary content, not text',
        'binary_content',
      ),
    );
  }
}

/** 400: the SVG has a script, an event handler, a DTD or a reference outside the document. */
export class UnsafeSvgException extends BadRequestException {
  constructor() {
    super(codedErrorBody(400, 'Bad Request', 'The SVG contains forbidden content', 'unsafe_svg'));
  }
}

/** 415: the content is of another format than the extension says. */
export class ContentMismatchException extends UnsupportedMediaTypeException {
  constructor() {
    super(
      codedErrorBody(
        415,
        'Unsupported Media Type',
        'The content does not match the file extension',
        'content_mismatch',
      ),
    );
  }
}

/** 503: every thread is busy and the queue is full. */
export class ConversionBusyException extends ServiceUnavailableException {
  constructor() {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'Too many conversions right now, try again later',
        'conversion_busy',
      ),
    );
  }
}

/** 429: this user already runs the maximum number of conversions. */
export class ConversionLimitException extends HttpException {
  constructor() {
    super(
      codedErrorBody(
        429,
        'Too Many Requests',
        'Too many conversions in progress, wait for one to finish',
        'conversion_limit',
      ),
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export class TempAreaUnavailableException extends ServiceUnavailableException {
  /** `code`: the system code (ENOSPC), read by the error log; the body never carries it. */
  constructor(readonly code = 'temp_area_unavailable') {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'Files cannot be processed right now, try again later',
        'temp_area_unavailable',
      ),
    );
  }
}

/** 503: the converting process does not start. */
export class ConverterUnavailableException extends ServiceUnavailableException {
  constructor() {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'Files cannot be converted right now, try again later',
        'converter_unavailable',
      ),
    );
  }
}

/** 503: without a history row the result is not given out. */
export class HistoryUnavailableException extends ServiceUnavailableException {
  /** `code`: the database code, read by the error log; the body never carries it. */
  constructor(readonly code = 'history_unavailable') {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'The conversion cannot be recorded right now, try again later',
        'history_unavailable',
      ),
    );
  }
}

export class ConversionTimeoutException extends GatewayTimeoutException {
  constructor() {
    super(
      codedErrorBody(
        504,
        'Gateway Timeout',
        'The conversion did not finish in time',
        'conversion_timeout',
      ),
    );
  }
}
