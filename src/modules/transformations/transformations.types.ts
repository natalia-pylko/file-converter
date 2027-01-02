import type { Readable } from 'node:stream';

import type { ConversionOptions } from './converter.types';
import type { TransformationType } from './transformation-type.enum';

/** A finished attempt, ready for the history: either a size or an error code. */
export interface NewTransformation {
  id: string;
  userId: string;
  type: TransformationType;
  sourceFormat: string;
  targetFormat: string;
  inputSize: number;
  startedAt: Date;
  completedAt: Date;
  durationMs: number;
  result: { outputSize: number } | { errorCode: string };
}

/** What a route has read from the request into the temporary input file. */
export interface ReceivedInput {
  source: string;
  target: string;
  inputSize: number;
  options?: ConversionOptions;
}

export interface FinishedTransformation {
  id: string;
  contentType: string;
  extension: string;
  size: number;
  /** The whole result; the temporary files are removed when it closes. */
  stream: Readable;
}

/** Log fields of one attempt; what is not known yet is absent. */
export interface AttemptFields {
  transformationId: string;
  userId: string;
  type: TransformationType;
  sourceFormat?: string;
  targetFormat?: string;
  inputSize?: number;
  outputSize?: number;
  /** Pixels of the result, for images only. */
  width?: number;
  height?: number;
  durationMs?: number;
  /** System code of an outage behind the error, e.g. ENOSPC. */
  causeCode?: string;
}
