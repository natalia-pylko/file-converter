import { Logger } from '@nestjs/common';

import { errorCodeOf } from '@/core/logging/error-code';

import { RedisUnavailableException } from './redis-unavailable.exception';

const logger = new Logger('Redis');

// Skipping a security limit while Redis is down would let brute force through: 503 instead.
export async function failClosed<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    // ioredis errors without a code (offline queue, OOM reply) are told apart by name.
    const errorCode = errorCodeOf(error) ?? (error instanceof Error ? error.name : undefined);
    logger.warn({ message: 'Redis call failed', errorCode });
    throw new RedisUnavailableException(error);
  }
}
