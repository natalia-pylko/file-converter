import type { TransformationStatus } from '../transformation-status.enum';
import type { TransformationType } from '../transformation-type.enum';

/** The canonical set: an absent filter is null. */
export interface HistoryQuery {
  limit: number;
  type: TransformationType | null;
  sourceFormat: string | null;
  targetFormat: string | null;
  status: TransformationStatus | null;
  /** ISO UTC, `toISOString()`. */
  createdAtFrom: string | null;
  createdAtTo: string | null;
}

export interface HistoryInput {
  query: HistoryQuery;
  cursor: string | null;
}

export interface HistoryPosition {
  /** With microseconds, as Postgres stores it. */
  createdAt: string;
  id: string;
}

export type HistoryScope = 'self' | 'admin';

export type CursorProblem = 'format' | 'version' | 'position' | 'query_mismatch';
