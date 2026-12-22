import type { HmacKey } from './hmac-key-ring.types';

const KID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const MIN_SECRET_BYTES = 32;

/** `kid:secret,kid2:secret`; bad entries are kept for hmacKeyRingProblem, not dropped. */
export function parseHmacKeyRing(value: string): HmacKey[] {
  return value.split(',').map((item) => {
    const entry = item.trim();
    const colon = entry.indexOf(':');
    return colon === -1
      ? { kid: '', secret: entry }
      : { kid: entry.slice(0, colon), secret: entry.slice(colon + 1) };
  });
}

/** Undefined = a good ring. Names an entry by its position: a malformed one may be the secret itself. */
export function hmacKeyRingProblem(ring: HmacKey[], activeKid: string): string | undefined {
  const kids = new Set<string>();
  const secrets = new Set<string>();
  for (const [index, { kid, secret }] of ring.entries()) {
    const key = `key ${index + 1}`;
    if (!KID_PATTERN.test(kid)) return `${key} must be kid:secret`;
    // A stray space would pass as a byte of the key and hide a repeated or shared secret.
    if (/\s/.test(secret)) return `${key} must have no spaces in the secret`;
    if (Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
      return `${key} must be at least ${MIN_SECRET_BYTES} bytes`;
    }
    if (kids.has(kid)) return `${key} repeats a kid`;
    if (secrets.has(secret)) return `${key} repeats a secret`;
    kids.add(kid);
    secrets.add(secret);
  }
  return kids.has(activeKid) ? undefined : 'has no key with the active kid';
}
