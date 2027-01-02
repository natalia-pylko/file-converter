import { isUUID } from 'class-validator';

import { isDbTime, isIsoTime } from '@/core/cursor/db-time';

import { USER_LIST_ORDERS, USER_LIST_SORTS } from '../user-list.constants';
import type { CursorPayload } from './user-list-cursor.types';

const HASH = /^[0-9a-f]{64}$/;

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  (values as readonly unknown[]).includes(value);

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
