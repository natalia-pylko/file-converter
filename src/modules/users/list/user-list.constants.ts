import { UserStatus } from '../user-status.enum';

/** The whole contract of the query: any other parameter is a 400. */
export const USER_LIST_PARAMS = [
  'cursor',
  'limit',
  'searchBy',
  'q',
  'status',
  'sort',
  'order',
] as const;
export const USER_LIST_SORTS = ['createdAt', 'id'] as const;
export const USER_LIST_ORDERS = ['asc', 'desc'] as const;
export const USER_LIST_SEARCH_FIELDS = ['id', 'email', 'displayName'] as const;

export const USER_LIST_DEFAULT_LIMIT = 20;
export const USER_LIST_MAX_LIMIT = 100;

/** Messages never repeat the value: 400 messages are logged, and `q` is personal data. */
export const UNKNOWN_PARAM_MESSAGE = `query may contain only: ${USER_LIST_PARAMS.join(', ')}`;
export const CURSOR_MESSAGE = 'cursor must be the nextCursor of the previous page, sent once';
export const LIMIT_MESSAGE = `limit must be an integer from 1 to ${USER_LIST_MAX_LIMIT}`;
export const SEARCH_BY_MESSAGE = `searchBy must be one of: ${USER_LIST_SEARCH_FIELDS.join(', ')}`;
export const STATUS_FILTER_MESSAGE = `status must be one of: ${Object.values(UserStatus).join(', ')}`;
export const SORT_MESSAGE = `sort must be one of: ${USER_LIST_SORTS.join(', ')}`;
export const ORDER_MESSAGE = `order must be one of: ${USER_LIST_ORDERS.join(', ')}`;
export const Q_MESSAGE = 'q must be a string, sent once';
export const SEARCH_PAIR_MESSAGE = 'searchBy and q must be sent together';
export const Q_ID_MESSAGE = 'q must be 1-128 letters, digits, "_" or "-" for searchBy=id';
export const Q_EMAIL_MESSAGE =
  'q must be 3-254 visible ASCII characters without spaces for searchBy=email';
export const Q_DISPLAY_NAME_MESSAGE =
  'q must be 3-80 characters after trimming, without control characters, for searchBy=displayName';
