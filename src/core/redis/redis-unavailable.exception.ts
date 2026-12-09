import { ServiceUnavailableException } from '@nestjs/common';

export class RedisUnavailableException extends ServiceUnavailableException {
  // Read by errorCodeOf for the 503 error log; not part of the response body.
  readonly code = 'redis_unavailable';

  constructor(cause?: unknown) {
    // With an options object Nest drops its default `error` field, so it is set here.
    super('Service temporarily unavailable', { cause, description: 'Service Unavailable' });
  }
}
