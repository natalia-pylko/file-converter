import { randomBytes } from 'node:crypto';

/** `.invalid` never resolves: no letter can reach the address that replaces a deleted user's one. */
export function generateTombstoneEmail(): string {
  return `deleted.${randomBytes(16).toString('hex')}@example.invalid`;
}
