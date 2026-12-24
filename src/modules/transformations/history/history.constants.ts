import { TransformationStatus } from '../transformation-status.enum';
import { TransformationType } from '../transformation-type.enum';

/** The whole contract of the query: any other parameter is a 400. */
export const HISTORY_PARAMS = [
  'cursor',
  'limit',
  'type',
  'sourceFormat',
  'targetFormat',
  'status',
  'createdAtFrom',
  'createdAtTo',
] as const;

/** Course 5.2.3; only `not_requested` until results can be stored (12b). */
export const STORAGE_STATUSES = ['not_requested', 'pending', 'available', 'error'] as const;

export const HISTORY_DEFAULT_LIMIT = 20;
export const HISTORY_MAX_LIMIT = 100;

/** Messages never repeat the value: 400 messages are logged. */
export const UNKNOWN_PARAM_MESSAGE = `query may contain only: ${HISTORY_PARAMS.join(', ')}`;
export const CURSOR_MESSAGE = 'cursor must be the nextCursor of the previous page, sent once';
export const LIMIT_MESSAGE = `limit must be an integer from 1 to ${HISTORY_MAX_LIMIT}`;
export const TYPE_MESSAGE = `type must be one of: ${Object.values(TransformationType).join(', ')}`;
export const SOURCE_FORMAT_MESSAGE = 'sourceFormat must be a supported source format, sent once';
export const TARGET_FORMAT_MESSAGE = 'targetFormat must be a supported target format, sent once';
export const STATUS_MESSAGE = `status must be one of: ${Object.values(TransformationStatus).join(', ')}`;
export const DATE_MESSAGE =
  'createdAtFrom and createdAtTo must be UTC dates like 2026-01-31T12:00:00Z, sent once';
export const PERIOD_MESSAGE = 'createdAtFrom must be earlier than createdAtTo';
