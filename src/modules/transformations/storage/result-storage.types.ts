import type { Readable } from 'node:stream';

import type { StorageStatus } from '../storage-status.enum';

export type StoredFileRead =
  | { status: 'found'; stream: Readable; size: number }
  | { status: 'not_found' };

export type StoredFileDelete = 'deleted' | 'not_found';

export interface PendingRow {
  id: string;
  userId: string;
  key: string;
  completedAt: Date;
  outputSize: number;
}

/** `retry`: the row stays `pending`. */
export type SaveOutcome =
  | { status: 'available'; until: Date }
  | { status: 'error'; code: string }
  | { status: 'retry' };

export interface ExpiredRow {
  id: string;
  userId: string;
  key: string;
  size: number;
}

/** What decides which files of a row must go before the row itself. */
export interface StoredRow {
  id: string;
  userId: string;
  size: number | null;
  key: string | null;
  storageStatus: StorageStatus;
}

export type DeleteReason = 'expired' | 'history_retention' | 'user_deleted';

/** Course 1.5: one report per file. */
export interface DeleteReport {
  reason: DeleteReason;
  userId: string;
  transformationId: string;
  size: number | null;
  /** `retry`: the file and its row stay until the next run. */
  result: 'deleted' | 'not_found' | 'retry';
  errorCode?: string;
  durationMs: number;
}

export interface SaveReport {
  userId: string;
  transformationId: string;
  size: number;
  result: SaveOutcome['status'];
  errorCode?: string;
  /** Code or class name of an unexpected failure behind `storage_failed`. */
  causeCode?: string;
  durationMs: number;
}
