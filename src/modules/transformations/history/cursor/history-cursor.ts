import { isUUID } from 'class-validator';

import { isDbTime } from '@/core/cursor/db-time';
import { readCursorJson } from '@/core/cursor/read-cursor-json';

import { InvalidHistoryCursorException } from '../history.exceptions';
import type { HistoryPosition, HistoryQuery } from '../history.types';

const VERSION = 1;
const MAX_LENGTH = 2048;

export function encodeHistoryCursor(query: HistoryQuery, after: HistoryPosition): string {
  const payload = { v: VERSION, createdAt: after.createdAt, id: after.id, q: query };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

/** Not signed: the SQL is always bound to one user. Throws InvalidHistoryCursorException. */
export function decodeHistoryCursor(cursor: string, query: HistoryQuery): HistoryPosition {
  const payload = cursor.length > MAX_LENGTH ? null : readCursorJson(cursor);
  if (payload === null) throw new InvalidHistoryCursorException('format');
  if (payload.v !== VERSION) throw new InvalidHistoryCursorException('version');
  const { createdAt, id, q } = payload;
  if (!isDbTime(createdAt) || typeof id !== 'string' || !isUUID(id)) {
    throw new InvalidHistoryCursorException('position');
  }
  if (!isSameQuery(q, query)) throw new InvalidHistoryCursorException('query_mismatch');
  return { createdAt, id };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function isSameQuery(value: unknown, query: HistoryQuery): boolean {
  if (!isObject(value)) return false;
  const keys = Object.keys(query) as (keyof HistoryQuery)[];
  return (
    Object.keys(value).length === keys.length && keys.every((key) => value[key] === query[key])
  );
}
