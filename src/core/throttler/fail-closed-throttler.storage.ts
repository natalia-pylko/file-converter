import { ThrottlerStorage } from '@nestjs/throttler';

import { failClosed } from '@/core/redis/fail-closed';

// Without it a Redis error inside ThrottlerGuard becomes a 500.
export class FailClosedThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly storage: ThrottlerStorage) {}

  increment(...args: Parameters<ThrottlerStorage['increment']>) {
    return failClosed(() => this.storage.increment(...args));
  }
}
