import { QueryFailedError } from 'typeorm';

// By property, not `instanceof Error`: fs errors fail that check under Jest.
const fieldOf = (error: unknown, field: 'code' | 'name' | 'message'): string | undefined => {
  if (typeof error !== 'object' || error === null) return undefined;
  const value: unknown = (error as Record<string, unknown>)[field];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
};

// node-pg client errors have no code; their fixed texts (exact match) are mapped, other messages never leave.
const PG_CLIENT_ERROR_CODES: ReadonlyMap<string, string> = new Map([
  ['Query read timeout', 'pg_query_timeout'],
  ['Connection terminated unexpectedly', 'pg_connection_terminated'],
  ['Connection terminated', 'pg_connection_terminated'],
  ['timeout exceeded when trying to connect', 'pg_connect_timeout'],
  ['Client has encountered a connection error and is not queryable', 'pg_client_broken'],
  ['Client was closed and is not queryable', 'pg_client_closed'],
]);

/** Only the code (ECONNREFUSED, 57P01, pg_query_timeout…), never the message: it may contain an address or a query. */
export function errorCodeOf(error: unknown): string | undefined {
  const target: unknown = error instanceof QueryFailedError ? error.driverError : error;
  const message = fieldOf(target, 'message');
  return fieldOf(target, 'code') ?? (message ? PG_CLIENT_ERROR_CODES.get(message) : undefined);
}

/** The code, else the class name (a bug has no code), else `unknown`; never the message. */
export function errorCodeOrName(error: unknown): string {
  return errorCodeOf(error) ?? fieldOf(error, 'name') ?? 'unknown';
}
