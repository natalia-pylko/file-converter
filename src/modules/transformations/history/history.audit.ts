import { Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import {
  DatabaseEndpoint,
  isDatabaseUnavailable,
  isStatementTimeout,
} from '@/core/database/postgres-errors';
import { UserNotFoundException } from '@/modules/users/users.exceptions';

import { HistoryRateLimitedException, InvalidHistoryCursorException } from './history.exceptions';
import type { HistoryRequest, HistoryResult } from './history.types';

/** Which filters were used by name, never their values, the cursor or the listed operations. */
@Injectable()
export class HistoryAudit {
  private readonly logger = new Logger('Transformations');
  private readonly db: DatabaseEndpoint;

  constructor(config: ConfigService) {
    this.db = { host: config.get('POSTGRES_HOST'), port: config.get('POSTGRES_PORT') };
  }

  listed(fields: HistoryRequest & HistoryResult & { durationMs: number }): void {
    const { itemCount, hasNext } = fields;
    this.logger.log({
      message: 'Transformation history listed',
      event: 'transformations_history_listed',
      result: 'ok',
      ...this.requestFields(fields),
      itemCount,
      hasNext,
    });
  }

  /** Only the refusals of the history itself; 401 and 403 are logged by the guard, the rest by HttpExceptionFilter. */
  failed(fields: HistoryRequest & { durationMs: number }, error: unknown): void {
    const request = this.requestFields(fields);
    if (error instanceof InvalidHistoryCursorException) {
      this.logger.warn({
        message: `History cursor refused (${error.problem})`,
        event: 'transformations_history_invalid_cursor',
        result: 'invalid_cursor',
        problem: error.problem,
        ...request,
      });
    } else if (error instanceof HistoryRateLimitedException) {
      this.logger.warn({
        message: 'Transformation history rate limited',
        event: 'transformations_history_rate_limited',
        result: 'rate_limited',
        ...request,
      });
    } else if (error instanceof UserNotFoundException) {
      this.logger.warn({
        message: 'Transformation history target not found',
        event: 'transformations_history_target_not_found',
        result: 'not_found',
        ...request,
      });
    } else if (isDatabaseUnavailable(error, this.db)) {
      const category = isStatementTimeout(error) ? 'timeout' : 'database';
      this.logger.error({
        message: `Transformation history unavailable (${category})`,
        event: 'transformations_history_unavailable',
        result: 'unavailable',
        category,
        ...request,
      });
    }
  }

  retentionDeleted(count: number, durationMs: number): void {
    this.logger.log({
      message: `Old transformations deleted (${count})`,
      event: 'transformations_retention_deleted',
      result: 'ok',
      count,
      durationMs,
    });
  }

  retentionFailed(errorCode: string): void {
    this.logger.error({
      message: 'Transformation retention failed',
      event: 'transformations_retention_failed',
      result: 'error',
      errorCode,
    });
  }

  private requestFields({
    actorUserId,
    scope,
    targetUserId,
    input: { query, cursor },
    durationMs,
  }: HistoryRequest & { durationMs: number }) {
    const { limit, ...filters } = query;
    return {
      actorUserId,
      scope,
      ...(targetUserId !== undefined && { targetUserId }),
      filters: Object.entries(filters)
        .filter(([, value]) => value !== null)
        .map(([name]) => name),
      limit,
      hasCursor: cursor !== null,
      durationMs,
    };
  }
}
