import type { TEXT_FORMATS } from './text-format.constants';

export type TextFormat = (typeof TEXT_FORMATS)[number];

export interface TableDocument {
  kind: 'table';
  columns: string[];
  rows: string[][];
}

/** `value` is JSON-like: plain objects, arrays and scalars. */
export interface ValueDocument {
  kind: 'value';
  value: unknown;
}

export type ParsedDocument = TableDocument | ValueDocument;

export type ConversionErrorCode =
  | 'invalid_encoding'
  | 'invalid_syntax'
  | 'unsupported_structure'
  | 'binary_content'
  | 'result_too_large'
  | 'document_too_complex';
