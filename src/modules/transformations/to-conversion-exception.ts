import { type HttpException, InternalServerErrorException } from '@nestjs/common';

import type { ConversionErrorCode } from './converter.types';
import {
  BinaryContentException,
  ConversionTimeoutException,
  DocumentTooComplexException,
  InvalidEncodingException,
  InvalidSyntaxException,
  ResultTooLargeException,
  TempAreaUnavailableException,
  UnsupportedStructureException,
} from './transformations.exceptions';

const EXCEPTIONS: Record<ConversionErrorCode, new () => HttpException> = {
  invalid_encoding: InvalidEncodingException,
  invalid_syntax: InvalidSyntaxException,
  unsupported_structure: UnsupportedStructureException,
  binary_content: BinaryContentException,
  result_too_large: ResultTooLargeException,
  document_too_complex: DocumentTooComplexException,
  timeout: ConversionTimeoutException,
  temp_area_unavailable: TempAreaUnavailableException,
  internal_error: InternalServerErrorException,
};

export const toConversionException = (code: ConversionErrorCode): HttpException =>
  new EXCEPTIONS[code]();
