import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

/** Argon2id: the hash string holds algorithm, params and salt, so no separate salt column. */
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
