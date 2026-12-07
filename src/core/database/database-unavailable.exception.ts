import { ServiceUnavailableException } from '@nestjs/common';

/** 503 instead of 500 when the DB is down: the request was fine, a retry later may succeed. */
export class DatabaseUnavailableException extends ServiceUnavailableException {
  constructor() {
    super('Service temporarily unavailable');
  }
}
