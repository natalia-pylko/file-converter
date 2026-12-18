import { randomBytes, randomInt } from 'node:crypto';

const OTP_LENGTH = 6;
const LINK_SECRET_BYTES = 32;

/** Cryptographic randomness (not Math.random); leading zeros kept: "004217". */
export function generateOtp(): string {
  return randomInt(0, 10 ** OTP_LENGTH)
    .toString()
    .padStart(OTP_LENGTH, '0');
}

/** 32 random bytes → 43 URL-safe chars. */
export function generateLinkSecret(): string {
  return randomBytes(LINK_SECRET_BYTES).toString('base64url');
}
