import { Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { DatabaseEndpoint, isDatabaseUnavailable } from '@/core/database/postgres-errors';
import { errorCodeOf } from '@/core/logging/error-code';

import type { DeletionAcceptResult, DeletionRejection } from './deletion.types';

const OPERATION = 'admin_deletion';

/** Course 3.1.6: no user id, job id or email — the operation and the result only. */
@Injectable()
export class DeletionAudit {
  private readonly logger = new Logger('Users');
  private readonly db: DatabaseEndpoint;

  constructor(config: ConfigService) {
    this.db = { host: config.get('POSTGRES_HOST'), port: config.get('POSTGRES_PORT') };
  }

  accepted(result: DeletionAcceptResult): void {
    this.logger.log({
      message: `User deletion ${result}`,
      event: 'users_deletion_accepted',
      operation: OPERATION,
      result,
    });
  }

  rejected(result: DeletionRejection): void {
    this.logger.warn({
      message: `User deletion rejected (${result})`,
      event: 'users_deletion_rejected',
      operation: OPERATION,
      result,
    });
  }

  /** No message: a driver message may hold SQL values. A lost COMMIT leaves the outcome unknown. */
  failed(error: unknown): void {
    const event = {
      message: 'User deletion failed, the outcome may be unknown',
      event: 'users_deletion_failed',
      operation: OPERATION,
      result: 'failed',
      category: isDatabaseUnavailable(error, this.db) ? 'database_unavailable' : 'unexpected',
      errorName: error instanceof Error ? error.constructor.name : typeof error,
      errorCode: errorCodeOf(error),
    };
    const stack = stackFramesOf(error);
    this.logger.error(event, ...(stack ? [stack] : []));
  }

  notReady(): void {
    this.logger.error({
      message: 'User deletion refused: not all user data has an eraser',
      event: 'users_deletion_not_ready',
      operation: OPERATION,
      result: 'not_ready',
    });
  }

  inconsistent(): void {
    this.logger.error({
      message: 'User deletion state is inconsistent: marked for deletion without a job',
      event: 'users_deletion_inconsistent',
      operation: OPERATION,
      result: 'inconsistent',
    });
  }
}

/** Where it failed, without the message lines. The class name first: Nest needs it to see a stack. */
function stackFramesOf(error: unknown): string | undefined {
  if (!(error instanceof Error) || !error.stack) {
    return undefined;
  }
  const frames = error.stack
    .replace(error.message, '')
    .split('\n')
    .filter((line) => /^\s+at /.test(line));
  return [error.constructor.name, ...frames].join('\n');
}
