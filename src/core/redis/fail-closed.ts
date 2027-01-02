import { Logger } from '@nestjs/common';

import { errorCodeOrName } from '@/core/logging/error-code';

import { RedisUnavailableException } from './redis-unavailable.exception';

const logger = new Logger('Redis');

// Skipping a security limit while Redis is down would let brute force through: 503 instead.
export async function failClosed<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    logger.warn({ message: 'Redis call failed', errorCode: errorCodeOrName(error) });
    throw new RedisUnavailableException(error);
  }
}
