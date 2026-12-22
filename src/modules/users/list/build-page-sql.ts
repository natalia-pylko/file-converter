import type {
  UserListOrder,
  UserListPosition,
  UserListQuery,
  UserListSearchField,
  UserListSort,
} from './user-list.types';

/** RFC 3339 UTC with the microseconds a JS Date would drop. */
export const utcText = (expression: string): string =>
  `to_char(${expression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** The only SQL that depends on the query: chosen from these maps, never taken from the client. */
const SORT_COLUMNS: Record<UserListSort, string> = {
  createdAt: 'created_at, id',
  id: 'id, created_at',
};
const DIRECTIONS: Record<UserListOrder, { compare: string; sort: string }> = {
  asc: { compare: '>', sort: 'ASC' },
  desc: { compare: '<', sort: 'DESC' },
};
/** `^@` = "starts with": unlike LIKE it has no wildcards. The name expression repeats its index word for word. */
const SEARCH_CONDITIONS: Record<UserListSearchField, (param: string) => string> = {
  id: (param) => `id = ${param}::uuid`,
  email: (param) => `email ^@ ${param}::text`,
  displayName: (param) =>
    `display_name IS NOT NULL AND lower(normalize(display_name, NFC)) ^@ lower(normalize(${param}::text, NFC))`,
};

/** Keyset page: rows after the last one shown, `limit + 1` of them, only the columns of the safe profile. */
export function buildPageSql(
  { limit, sort, order, status, search }: UserListQuery,
  snapshotAt: string,
  after: UserListPosition | null,
): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const bind = (value: unknown): string => `$${params.push(value)}`;
  const { compare, sort: direction } = DIRECTIONS[order];
  const columns = SORT_COLUMNS[sort];

  const where = [`created_at < ${bind(snapshotAt)}::timestamptz`];
  if (after) {
    const createdAt = `${bind(after.createdAt)}::timestamptz`;
    const id = `${bind(after.id)}::uuid`;
    const last = sort === 'id' ? `${id}, ${createdAt}` : `${createdAt}, ${id}`;
    where.push(`(${columns}) ${compare} (${last})`);
  }
  if (status) where.push(`status = ${bind(status)}::user_status`);
  if (search) where.push(SEARCH_CONDITIONS[search.by](bind(search.q)));

  const orderBy = columns
    .split(', ')
    .map((column) => `${column} ${direction}`)
    .join(', ');
  const sql = `
    SELECT id, email, display_name AS "displayName", photo_key AS "photoKey", status,
           created_at AS "createdAt", updated_at AS "updatedAt",
           ${utcText('created_at')} AS "createdAtText"
    FROM users
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderBy}
    LIMIT ${bind(limit + 1)}`;
  return { sql, params };
}
