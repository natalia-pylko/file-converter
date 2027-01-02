import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

import { DatabaseEndpoint, isDatabaseUnavailable } from './postgres-errors';

/** One place that knows the DB address: tells a DB outage (503) from a bug or another socket's error. */
@Injectable()
export class DatabaseOutageCheck {
  private readonly db: DatabaseEndpoint;

  constructor(config: ConfigService) {
    this.db = { host: config.get('POSTGRES_HOST'), port: config.get('POSTGRES_PORT') };
  }

  isUnavailable(error: unknown): boolean {
    return isDatabaseUnavailable(error, this.db);
  }
}
