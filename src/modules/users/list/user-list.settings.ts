import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { parseHmacKeyRing } from '@/core/config/hmac-key-ring';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';

/** Separate from UsersSettings, which e2e replace as a whole. The key ring is validated at startup. */
@Injectable()
export class UserListSettings {
  /** By `kid`; a Map, so a kid like `__proto__` from a cursor finds nothing. */
  readonly cursorKeys: ReadonlyMap<string, KeyedHmac>;
  /** Signs new cursors; the other keys only verify the ones issued before a rotation. */
  readonly activeKid: string;
  /** Window of the per-administrator limit, ms. */
  readonly windowMs: number;
  readonly limit: number;
  /** Course 1.3.1: a longer query is cancelled by the database, 503. */
  readonly queryTimeoutMs: number = 2000;
  /** Course 1.5: a slower query gets a warning in the log. */
  readonly slowQueryMs: number = 500;

  constructor(config: ConfigService) {
    this.cursorKeys = new Map(
      parseHmacKeyRing(config.get('USER_LIST_CURSOR_HMAC_KEYS')).map(({ kid, secret }) => [
        kid,
        new KeyedHmac(secret),
      ]),
    );
    this.activeKid = config.get('USER_LIST_CURSOR_ACTIVE_KEY_ID');
    this.windowMs = config.get('THROTTLE_USER_LIST_TTL');
    this.limit = config.get('THROTTLE_USER_LIST_LIMIT');
  }
}
