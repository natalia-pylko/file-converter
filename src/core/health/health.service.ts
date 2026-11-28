import { Injectable } from '@nestjs/common';
import { HealthCheckResult, HealthCheckService, TypeOrmHealthIndicator } from '@nestjs/terminus';

@Injectable()
export class HealthService {
  constructor(
    private readonly healthCheckService: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
  ) {}

  getEmptyResponse(): HealthCheckResult {
    return {
      status: 'ok',
      details: {},
    };
  }

  /** `SELECT 1` on the main connection: 200 if it answers, 503 with `database: down` otherwise. */
  checkHealth(): Promise<HealthCheckResult> {
    return this.healthCheckService.check([() => this.db.pingCheck('database')]);
  }
}
