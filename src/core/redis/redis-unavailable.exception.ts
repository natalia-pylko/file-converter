import { ServiceUnavailableException } from '@nestjs/common';

export class RedisUnavailableException extends ServiceUnavailableException {
  constructor(cause?: unknown) {
    // Same body as a DB outage: the client does not need to know which store failed.
    super('Service temporarily unavailable', { cause });
  }
}
