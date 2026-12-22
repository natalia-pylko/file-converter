import type { ConversionErrorCode } from '../../converter.types';
import type { TextFormat } from '../formats/text-format.types';

/** Sent to the thread: plain data only. */
export interface TextConversionJob {
  source: TextFormat;
  target: TextFormat;
  inputPath: string;
  outputPath: string;
  maxOutputBytes: number;
}

/** Returned, not thrown: an error class does not survive the way between threads. */
export type TextConversionResult =
  | { ok: true; size: number }
  | { ok: false; code: ConversionErrorCode; errorName?: string };
