import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

/**
 * Password hashing with Argon2id (slow, memory-hard, per-password random salt).
 * The returned string contains algorithm, parameters, salt and hash, so no separate salt column.
 * Used by registration now and by login (verify) later.
 */
@Injectable()
export class PasswordService {
  hash(plain: string): Promise<string> {
    return argon2.hash(plain, { type: argon2.argon2id });
  }

  /** Re-hashes `plain` with the salt and params stored in `hash` and compares in constant time. */
  verify(hash: string, plain: string): Promise<boolean> {
    return argon2.verify(hash, plain);
  }
}
