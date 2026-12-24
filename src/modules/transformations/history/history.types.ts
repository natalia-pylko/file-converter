import type { StorageStatus } from '../storage-status.enum';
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

/** One history row as the SQL returns it. */
export interface HistoryRow {
  id: string;
  type: TransformationType;
  sourceFormat: string;
  targetFormat: string;
  status: TransformationStatus;
  inputSize: number;
  outputSize: number | null;
  durationMs: number;
  errorCode: string | null;
  createdAt: Date;
  /** Keeps the microseconds a JS Date drops: the cursor position. */
  createdAtText: string;
  storageStatus: StorageStatus;
  /** Set only while the file is stored. */
  fileUntil: Date | null;
}

/** What the log may say about a request; the cursor itself is never written. */
export interface HistoryRequest {
  actorUserId: string;
  scope: HistoryScope;
  /** Only with `scope: 'admin'`. */
  targetUserId?: string;
  input: HistoryInput;
}

export interface HistoryResult {
  itemCount: number;
  hasNext: boolean;
}
