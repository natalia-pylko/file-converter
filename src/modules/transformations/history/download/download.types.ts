import type { Readable } from 'node:stream';

import type { StorageStatus } from '../../storage-status.enum';
import type { TransformationStatus } from '../../transformation-status.enum';
import type { TransformationType } from '../../transformation-type.enum';
import type { HistoryScope } from '../history.types';

/** What the log may say about a download; never the key or a path. */
export interface DownloadRequest {
  actorUserId: string;
  scope: HistoryScope;
  /** Only with `scope: 'admin'`. */
  targetUserId?: string;
  itemId: string;
}

export interface StoredFileRow {
  status: TransformationStatus;
  storageStatus: StorageStatus;
  key: string | null;
  fileUntil: Date | null;
  type: TransformationType;
  targetFormat: string;
  outputSize: number | null;
}

export interface StoredFileOutput {
  contentType: string;
  extension: string;
}

export interface DownloadedFile extends StoredFileOutput {
  stream: Readable;
  size: number;
}
