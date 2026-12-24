import { isUUID } from 'class-validator';

import { InvalidHistoryCursorException } from '../history.exceptions';
import type { HistoryPosition, HistoryQuery } from '../history.types';

const VERSION = 1;
const MAX_LENGTH = 2048;
const DB_TIME = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function encodeHistoryCursor(query: HistoryQuery, after: HistoryPosition): string {
  const payload = { v: VERSION, createdAt: after.createdAt, id: after.id, q: query };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

/** Not signed: the SQL is always bound to one user. Throws InvalidHistoryCursorException. */
export function decodeHistoryCursor(cursor: string, query: HistoryQuery): HistoryPosition {
  const payload = readJsonObject(cursor);
  if (payload === null) throw new InvalidHistoryCursorException('format');
  if (payload.v !== VERSION) throw new InvalidHistoryCursorException('version');
  const { createdAt, id, q } = payload;
  if (!isDbTime(createdAt) || typeof id !== 'string' || !isUUID(id)) {
    throw new InvalidHistoryCursorException('position');
  }
  if (!isSameQuery(q, query)) throw new InvalidHistoryCursorException('query_mismatch');
  return { createdAt, id };
}

function readJsonObject(encoded: string): Record<string, unknown> | null {
  if (encoded.length > MAX_LENGTH) return null;
  const bytes = Buffer.from(encoded, 'base64url');
  // Buffer skips characters it does not know: only an exact round trip is really base64url.
  if (bytes.toString('base64url') !== encoded) return null;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function isDbTime(value: unknown): value is string {
  if (typeof value !== 'string' || !DB_TIME.test(value)) return false;
  const millis = value.replace(/\d{3}Z$/, 'Z');
  const time = Date.parse(millis);
  // The round trip rejects 30 February: Postgres would fail on it with a 500.
  return !Number.isNaN(time) && new Date(time).toISOString() === millis;
}

function isSameQuery(value: unknown, query: HistoryQuery): boolean {
  if (!isObject(value)) return false;
  const keys = Object.keys(query) as (keyof HistoryQuery)[];
  return (
    Object.keys(value).length === keys.length && keys.every((key) => value[key] === query[key])
  );
}
