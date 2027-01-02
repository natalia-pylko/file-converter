import { randomUUID } from 'node:crypto';

import { Injectable, OnModuleInit } from '@nestjs/common';
import argon2 from 'argon2';

import { ConfigService } from '@/core/config/config.service';

/** Argon2id: the hash string holds algorithm, params and salt, so no separate salt column. */
@Injectable()
export class PasswordService implements OnModuleInit {
  /** Same params as real hashes, so checking it takes as long as checking a real password. */
  private dummyHash?: string;
  private readonly options: argon2.HashOptions & { raw?: false };

  constructor(config: ConfigService) {
    this.options = {
      type: argon2.argon2id,
      memoryCost: config.get('PASSWORD_HASH_MEMORY_KIB'),
      timeCost: config.get('PASSWORD_HASH_TIME_COST'),
    };
  }

  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.hash(randomUUID());
  }

  hash(plain: string): Promise<string> {
    return argon2.hash(plain, this.options);
  }

  /** Re-hashes `plain` with the salt and params stored in `hash` and compares in constant time. */
  verify(hash: string, plain: string): Promise<boolean> {
    return argon2.verify(hash, plain);
  }

  /** No user or no hash → check against the dummy hash anyway: an unknown email must not answer faster. */
  async verifyOrDummy(hash: string | null | undefined, plain: string): Promise<boolean> {
    if (hash) {
      return this.verify(hash, plain);
    }
    if (!this.dummyHash) {
      throw new Error('PasswordService is not initialized');
    }
    await this.verify(this.dummyHash, plain);
    return false;
  }
}
