import type { TransformationType } from './transformation-type.enum';

/** What can be wrong with the document itself, whatever its format. */
export type DocumentErrorCode =
  | 'invalid_encoding'
  | 'invalid_syntax'
  | 'unsupported_structure'
  | 'binary_content'
  | 'result_too_large'
  | 'document_too_complex';

/** Safe for the history, the log and the client: never a library message. */
export type ConversionErrorCode =
  | DocumentErrorCode
  | 'timeout'
  | 'temp_area_unavailable'
  | 'internal_error';

/** Both files belong to the caller; the converter reads one and writes the other. */
export interface ConversionTask {
  inputPath: string;
  outputPath: string;
  signal: AbortSignal;
}

export type ConversionOutcome =
  | { ok: true; contentType: string; extension: string; size: number }
  | { ok: false; code: ConversionErrorCode };

/** One pair of formats. It knows nothing about HTTP, users or the history. */
export interface Converter {
  readonly type: TransformationType;
  readonly source: string;
  readonly target: string;
  /** Rejects only with ConversionPoolBusyError; any other failure is an outcome. */
  convert(task: ConversionTask): Promise<ConversionOutcome>;
}

export interface ConversionDirections {
  source: string;
  target: string[];
}
