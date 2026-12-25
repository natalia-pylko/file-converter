import { QueryFailedError } from 'typeorm';

// By property, not `instanceof Error`: fs errors fail that check under Jest.
const fieldOf = (error: unknown, field: 'code' | 'name'): string | undefined => {
  if (typeof error !== 'object' || error === null) return undefined;
  const value: unknown = (error as Record<string, unknown>)[field];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
};

/** Only the code (ECONNREFUSED, 57P01…), never the message: it may contain an address or a query. */
export function errorCodeOf(error: unknown): string | undefined {
  return fieldOf(error instanceof QueryFailedError ? error.driverError : error, 'code');
}

/** The code, else the class name (a bug has no code), else `unknown`; never the message. */
export function errorCodeOrName(error: unknown): string {
  return errorCodeOf(error) ?? fieldOf(error, 'name') ?? 'unknown';
}
