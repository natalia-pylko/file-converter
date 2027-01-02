import { type HttpException, InternalServerErrorException } from '@nestjs/common';

import type { ConversionErrorCode } from './converter.types';
import {
  AnimatedImageException,
  BinaryContentException,
  ContentMismatchException,
  ConversionTimeoutException,
  ConverterUnavailableException,
  CorruptedImageException,
  DocumentTooComplexException,
  InvalidEncodingException,
  InvalidSyntaxException,
  ResultTooLargeException,
  TempAreaUnavailableException,
  UnsupportedDimensionsException,
  UnsafeSvgException,
  UnsupportedStructureException,
} from './transformations.exceptions';

const EXCEPTIONS: Record<ConversionErrorCode, new () => HttpException> = {
  invalid_encoding: InvalidEncodingException,
  invalid_syntax: InvalidSyntaxException,
  unsupported_structure: UnsupportedStructureException,
  binary_content: BinaryContentException,
  result_too_large: ResultTooLargeException,
  document_too_complex: DocumentTooComplexException,
  corrupted_image: CorruptedImageException,
  animated_image: AnimatedImageException,
  unsupported_dimensions: UnsupportedDimensionsException,
  content_mismatch: ContentMismatchException,
  unsafe_svg: UnsafeSvgException,
  timeout: ConversionTimeoutException,
  temp_area_unavailable: TempAreaUnavailableException,
  converter_unavailable: ConverterUnavailableException,
  internal_error: InternalServerErrorException,
};

export const toConversionException = (code: ConversionErrorCode): HttpException =>
  new EXCEPTIONS[code]();
