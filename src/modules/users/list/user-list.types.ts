import type { UserStatus } from '../user-status.enum';
import type { ProfileRow } from '../users.types';
import type {
  USER_LIST_ORDERS,
  USER_LIST_SEARCH_FIELDS,
  USER_LIST_SORTS,
} from './user-list.constants';

export type UserListSort = (typeof USER_LIST_SORTS)[number];
export type UserListOrder = (typeof USER_LIST_ORDERS)[number];
export type UserListSearchField = (typeof USER_LIST_SEARCH_FIELDS)[number];

/** `q` is already normalized for its field. */
export interface UserListSearch {
  by: UserListSearchField;
  q: string;
}

/** The query with defaults filled in: the cursor is bound to exactly these values. */
export interface UserListQuery {
  limit: number;
  sort: UserListSort;
  order: UserListOrder;
  status: UserStatus | null;
  search: UserListSearch | null;
}

export interface UserListInput {
  query: UserListQuery;
  cursor: string | null;
}

/** Where a page ended. Time as text: a JS Date drops the microseconds of Postgres. */
export interface UserListPosition {
  createdAt: string;
  id: string;
}

/** Where the next page starts; both come from a verified cursor. */
export interface UserListStart {
  snapshotAt: string;
  after: UserListPosition;
}

export interface UserListRow {
  profile: ProfileRow;
  position: UserListPosition;
}

export interface UserListPage {
  snapshotAt: string;
  /** Up to `limit + 1`: the extra one only says that there is a next page. */
  rows: UserListRow[];
}

/** What the log says about a served page. */
export interface UserListResult {
  itemCount: number;
  hasNext: boolean;
  durationMs: number;
}
