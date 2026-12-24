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
}

/** What decides which files of a row must go before the row itself. */
export interface StoredRow {
  key: string | null;
  storageStatus: StorageStatus;
}

export type DeleteReport =
  | { reason: 'expired'; userId: string; transformationId: string }
  | { reason: 'user_deleted'; userId: string; count: number };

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
