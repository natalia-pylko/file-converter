// A strict UUID before the dot: anything else would reach Postgres as an invalid uuid (500).
export const LINK_TOKEN_PATTERN =
  '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\.[A-Za-z0-9_-]{43}$';

/** The link carries the challenge id too: the row is found by id, then the HMAC is compared. */
export const linkToken = (challengeId: string, secret: string): string =>
  `${challengeId}.${secret}`;

/** The DTO has already checked the format, so the split always gives two parts. */
export function parseLinkToken(token: string): { challengeId: string; secret: string } {
  const [challengeId, secret] = token.split('.');
  return { challengeId, secret };
}
