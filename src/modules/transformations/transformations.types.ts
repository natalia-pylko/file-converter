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
