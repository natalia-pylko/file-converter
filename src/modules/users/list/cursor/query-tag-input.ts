import type { UserListQuery } from '../user-list.types';

/** JSON, not a join: no `q` can imitate the values next to it. */
export function queryTagInput({ limit, search, status, sort, order }: UserListQuery): string {
  return JSON.stringify([limit, search?.by ?? null, search?.q ?? null, status, sort, order]);
}
