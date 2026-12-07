import { QueryFailedError } from 'typeorm';

/** Only the code (ECONNREFUSED, 57P01…), never the message: it may contain an address or a query. */
export function errorCodeOf(error: unknown): string | undefined {
  const cause: unknown = error instanceof QueryFailedError ? error.driverError : error;
  return cause instanceof Error && 'code' in cause ? String(cause.code) : undefined;
}
