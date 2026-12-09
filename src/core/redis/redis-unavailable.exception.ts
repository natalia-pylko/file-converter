import { ServiceUnavailableException } from '@nestjs/common';

export class RedisUnavailableException extends ServiceUnavailableException {
  constructor(cause?: unknown) {
    // With an options object Nest drops its default `error` field, so it is set here.
    super('Service temporarily unavailable', { cause, description: 'Service Unavailable' });
  }
}
