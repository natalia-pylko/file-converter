import { Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import {
  DatabaseEndpoint,
  isDatabaseUnavailable,
  isStatementTimeout,
} from '@/core/database/postgres-errors';

import { InvalidCursorException, UserListRateLimitedException } from './user-list.exceptions';
import type { UserListInput, UserListResult } from './user-list.types';

const OPERATION = 'UserListController.list';

/** Course 3.1.7 §1.5: which parameters were used, never `q`, the cursor or anything of the listed users. */
@Injectable()
export class UserListAudit {
  private readonly logger = new Logger('Users');
  private readonly db: DatabaseEndpoint;

  constructor(config: ConfigService) {
    this.db = { host: config.get('POSTGRES_HOST'), port: config.get('POSTGRES_PORT') };
  }

  listed(actorUserId: string, input: UserListInput, result: UserListResult): void {
    this.logger.log({
      message: 'Users listed',
      event: 'users_listed',
      result: 'ok',
      ...this.requestFields(actorUserId, input),
      ...result,
    });
  }

  /** Only the refusals of the list itself; 401 and 403 are logged by the guard, the rest by HttpExceptionFilter. */
  failed(actorUserId: string, input: UserListInput, error: unknown): void {
    const request = this.requestFields(actorUserId, input);
    if (error instanceof InvalidCursorException) {
      this.logger.warn({
        message: `User list cursor refused (${error.problem})`,
        event: 'users_list_invalid_cursor',
        result: 'invalid_cursor',
        problem: error.problem,
        ...request,
      });
    } else if (error instanceof UserListRateLimitedException) {
      this.logger.warn({
        message: 'User list rate limited',
        event: 'users_list_rate_limited',
        result: 'rate_limited',
        ...request,
      });
    } else if (isDatabaseUnavailable(error, this.db)) {
      const category = isStatementTimeout(error) ? 'timeout' : 'database';
      this.logger.error({
        message: `User list unavailable (${category})`,
        event: 'users_list_unavailable',
        result: 'unavailable',
        category,
        ...request,
      });
    }
  }

  /** The app does not see the plan of a query; its duration (with the wait for a connection) is the available sign of a bad one. */
  slowQuery(actorUserId: string, input: UserListInput, queryMs: number): void {
    this.logger.warn({
      message: `User list query is slow (${queryMs} ms)`,
      event: 'users_list_slow_query',
      result: 'slow',
      queryMs,
      ...this.requestFields(actorUserId, input),
    });
  }

  private requestFields(actorUserId: string, { query, cursor }: UserListInput) {
    return {
      actorUserId,
      operation: OPERATION,
      limit: query.limit,
      sort: query.sort,
      order: query.order,
      searchBy: query.search?.by ?? null,
      hasStatus: query.status !== null,
      hasCursor: cursor !== null,
    };
  }
}
