export type TokenUse = 'access' | 'refresh';

/** Cookie Max-Age uses the same numbers, so a cookie never outlives its token. */
export const TOKEN_TTL_SECONDS: Record<TokenUse, number> = {
  access: 15 * 60,
  refresh: 30 * 24 * 60 * 60,
};

/** Log categories (course 1.5); the client always gets one `invalid_session`. */
export type TokenRejectReason =
  | 'missing'
  | 'malformed'
  | 'signature'
  | 'expired'
  | 'claims'
  | 'token_use';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export type TokenCheck = { ok: true; userId: string } | { ok: false; reason: TokenRejectReason };
