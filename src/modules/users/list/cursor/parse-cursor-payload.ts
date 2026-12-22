import { isUUID } from 'class-validator';

import { USER_LIST_ORDERS, USER_LIST_SORTS } from '../user-list.constants';
import type { CursorPayload } from './user-list-cursor.types';

const DB_TIME = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const HASH = /^[0-9a-f]{64}$/;

const isIsoTime = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const time = new Date(value);
  // The round trip rejects 30 February, which Date would quietly move to March.
  return !Number.isNaN(time.getTime()) && time.toISOString() === value;
};

const isDbTime = (value: unknown): value is string =>
  typeof value === 'string' && DB_TIME.test(value) && isIsoTime(value.replace(/\d{3}Z$/, 'Z'));

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  (values as readonly unknown[]).includes(value);

/** Strict base64url → JSON object; null for anything else. Nothing in it is trusted yet. */
export function readCursorJson(encoded: string): Record<string, unknown> | null {
  const bytes = Buffer.from(encoded, 'base64url');
  // Buffer skips characters it does not know: only an exact round trip is really base64url.
  if (encoded === '' || bytes.toString('base64url') !== encoded) return null;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Type and format of every field, after the signature: a value here goes into SQL parameters. */
export function isCursorPayload(raw: object): raw is CursorPayload {
  const payload = raw as Record<keyof CursorPayload, unknown>;
  const [createdAt, id] =
    payload.sort === 'id'
      ? [payload.lastTieBreaker, payload.lastSortValue]
      : [payload.lastSortValue, payload.lastTieBreaker];
  return (
    isOneOf(USER_LIST_SORTS, payload.sort) &&
    isOneOf(USER_LIST_ORDERS, payload.order) &&
    isDbTime(payload.snapshotAt) &&
    isDbTime(createdAt) &&
    isUUID(id) &&
    typeof payload.queryTag === 'string' &&
    HASH.test(payload.queryTag) &&
    isIsoTime(payload.issuedAt) &&
    isIsoTime(payload.expiresAt)
  );
}
