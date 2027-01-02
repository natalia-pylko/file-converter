import type { InvalidPhotoReason } from './user-photo.exceptions';
import type { UpdateContext } from '../update/user-update.types';

/** Same split as PATCH: who changes whose photo, under which operation. */
export type PhotoContext = UpdateContext;

/** Ids, sizes and timing only: never bytes, a file name, metadata, a path or the object key. */
export interface PhotoLogFields extends PhotoContext {
  targetUserId: string;
  /** Size of the stored (normalized) WebP. */
  sizeBytes?: number;
  durationMs?: number;
}

export type PhotoRejection =
  | InvalidPhotoReason
  | 'too_large'
  | 'unsupported_type'
  | 'not_found'
  | 'not_editable';

export type PhotoDependency = 'storage' | 'database';
