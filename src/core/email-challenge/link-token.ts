/** The link carries the challenge id too: the row is found by id, then the HMAC is compared. */
export const linkToken = (challengeId: string, secret: string): string =>
  `${challengeId}.${secret}`;

/** The DTO has already checked the format, so the split always gives two parts. */
export function parseLinkToken(token: string): { challengeId: string; secret: string } {
  const [challengeId, secret] = token.split('.');
  return { challengeId, secret };
}
