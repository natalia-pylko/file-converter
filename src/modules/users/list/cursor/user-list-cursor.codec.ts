import { Injectable } from '@nestjs/common';

import type { KeyedHmac } from '@/core/crypto/keyed-hmac';
import { readCursorJson } from '@/core/cursor/read-cursor-json';

import { InvalidCursorException } from '../user-list.exceptions';
import { UserListSettings } from '../user-list.settings';
import type { UserListQuery } from '../user-list.types';
import { isCursorPayload } from './parse-cursor-payload';
import { queryTagInput } from './query-tag-input';
import type { CursorPayload, CursorState } from './user-list-cursor.types';

const VERSION = 1;
const TTL_MS = 15 * 60_000;
/** Clocks of two app servers may differ by this much. */
const CLOCK_SKEW_MS = 30_000;
const MAX_LENGTH = 2048;
/** One key, two purposes: without a prefix a tag could be passed off as a signature. */
const SIGNATURE_PREFIX = 'users-list-cursor:';
const QUERY_TAG_PREFIX = 'users-list-query:';
const CURSOR_FORMAT = /^([A-Za-z0-9_-]+)\.([0-9a-f]{64})$/;

/** `nextCursor`: base64url(JSON) + "." + HMAC. Readable by the client, but not changeable; gives no access by itself. */
@Injectable()
export class UserListCursorCodec {
  constructor(private readonly settings: UserListSettings) {}

  encode(query: UserListQuery, { snapshotAt, issuedAt, after }: CursorState): string {
    const kid = this.settings.activeKid;
    const key = this.settings.cursorKeys.get(kid);
    // Startup validation guarantees the active key.
    if (!key) throw new Error('The active cursor key is missing');
    const byId = query.sort === 'id';
    const payload: CursorPayload = {
      v: VERSION,
      kid,
      sort: query.sort,
      order: query.order,
      snapshotAt,
      lastSortValue: byId ? after.id : after.createdAt,
      lastTieBreaker: byId ? after.createdAt : after.id,
      queryTag: key.hash(QUERY_TAG_PREFIX + queryTagInput(query)),
      issuedAt: issuedAt.toISOString(),
      expiresAt: new Date(issuedAt.getTime() + TTL_MS).toISOString(),
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encoded}.${key.hash(SIGNATURE_PREFIX + encoded)}`;
  }

  /** Checks everything against the query of this request; any doubt → 400 `invalid_cursor`. */
  decode(cursor: string, query: UserListQuery, now: Date): CursorState {
    const { payload, key } = this.verify(cursor);

    const issuedAt = new Date(payload.issuedAt);
    const expiresAt = Date.parse(payload.expiresAt);
    if (
      expiresAt - issuedAt.getTime() !== TTL_MS ||
      issuedAt.getTime() > now.getTime() + CLOCK_SKEW_MS
    ) {
      throw new InvalidCursorException('time');
    }
    if (now.getTime() >= expiresAt) throw new InvalidCursorException('expired');

    if (
      !key.matches(QUERY_TAG_PREFIX + queryTagInput(query), payload.queryTag) ||
      payload.sort !== query.sort ||
      payload.order !== query.order
    ) {
      throw new InvalidCursorException('query_mismatch');
    }

    const { snapshotAt, lastSortValue, lastTieBreaker } = payload;
    return {
      snapshotAt,
      issuedAt,
      after:
        payload.sort === 'id'
          ? { id: lastSortValue, createdAt: lastTieBreaker }
          : { createdAt: lastSortValue, id: lastTieBreaker },
    };
  }

  /** `kid` is inside the payload, so it and `v` are read before the signature check; nothing else is. */
  private verify(cursor: string): { payload: CursorPayload; key: KeyedHmac } {
    const parts = cursor.length <= MAX_LENGTH ? CURSOR_FORMAT.exec(cursor) : null;
    const raw = parts && readCursorJson(parts[1]);
    if (!parts || !raw) throw new InvalidCursorException('malformed');
    if (raw.v !== VERSION) throw new InvalidCursorException('version');
    if (typeof raw.kid !== 'string') throw new InvalidCursorException('malformed');

    const key = this.settings.cursorKeys.get(raw.kid);
    if (!key) throw new InvalidCursorException('unknown_key');
    if (!key.matches(SIGNATURE_PREFIX + parts[1], parts[2])) {
      throw new InvalidCursorException('signature');
    }
    if (!isCursorPayload(raw)) throw new InvalidCursorException('malformed');
    return { payload: raw, key };
  }
}
