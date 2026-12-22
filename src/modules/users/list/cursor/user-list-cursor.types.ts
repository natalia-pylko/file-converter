import type { UserListOrder, UserListPosition, UserListSort } from '../user-list.types';

/** What one walk through the list carries from page to page. The expiry is always issuedAt + 15 minutes. */
export interface CursorState {
  /** Database clock of the first page, text with microseconds: later registrations stay out. */
  snapshotAt: string;
  /** App clock of the first page; never moves, so a walk cannot be prolonged. */
  issuedAt: Date;
  after: UserListPosition;
}

/** Signed JSON, readable by the client: no email, name, status or `q` (only a keyed tag of them). */
export interface CursorPayload {
  v: number;
  kid: string;
  sort: UserListSort;
  order: UserListOrder;
  snapshotAt: string;
  lastSortValue: string;
  lastTieBreaker: string;
  queryTag: string;
  issuedAt: string;
  expiresAt: string;
}

/** For the log only: the client gets one 400 for every cause. */
export type CursorProblem =
  | 'malformed'
  | 'version'
  | 'unknown_key'
  | 'signature'
  | 'time'
  | 'expired'
  | 'query_mismatch';
