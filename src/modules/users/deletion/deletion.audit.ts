import { Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { DatabaseEndpoint, isDatabaseUnavailable } from '@/core/database/postgres-errors';
import { errorCodeOf } from '@/core/logging/error-code';

import type { DeletionAcceptResult, DeletionRejection } from './deletion.types';

const OPERATION = 'admin_deletion';
const JOB_OPERATION = 'deletion_job';
const STATUS_OPERATION = 'deletion_status';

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

  /** A lost COMMIT leaves the outcome unknown. */
  failed(error: unknown): void {
    this.logError(
      {
        message: 'User deletion failed, the outcome may be unknown',
        event: 'users_deletion_failed',
        operation: OPERATION,
        result: 'failed',
      },
      error,
    );
  }

  statusFailed(error: unknown): void {
    this.logError(
      {
        message: 'User deletion status lookup failed',
        event: 'users_deletion_status_failed',
        operation: STATUS_OPERATION,
        result: 'failed',
      },
      error,
    );
  }

  notReady(): void {
    this.logger.error({
      message: 'User deletion refused: not all user data has an eraser',
      event: 'users_deletion_not_ready',
      operation: OPERATION,
      result: 'not_ready',
    });
  }

  jobClaimed(attempt: number): void {
    this.logger.log({
      message: `User deletion job claimed (attempt ${attempt})`,
      event: 'users_deletion_job_claimed',
      operation: JOB_OPERATION,
      result: 'claimed',
      attempt,
    });
  }

  jobSucceeded(result: 'done' | 'already_done'): void {
    this.logger.log({
      message: `User deletion job ${result}`,
      event: 'users_deletion_job_succeeded',
      operation: JOB_OPERATION,
      result,
    });
  }

  jobRetryScheduled(errorCode: string, attempt: number): void {
    this.logger.warn({
      message: `User deletion job failed, retry scheduled (attempt ${attempt})`,
      event: 'users_deletion_job_retry',
      operation: JOB_OPERATION,
      result: 'retry',
      errorCode,
      attempt,
    });
  }

  jobFailed(errorCode: string, attempt: number): void {
    this.logger.error({
      message: `User deletion job failed for good on attempt ${attempt}`,
      event: 'users_deletion_job_failed',
      operation: JOB_OPERATION,
      result: 'failed',
      errorCode,
      attempt,
    });
  }

  jobsExhausted(count: number): void {
    this.logger.error({
      message: `User deletion jobs failed: lease expired on the last attempt (${count})`,
      event: 'users_deletion_job_exhausted',
      operation: JOB_OPERATION,
      result: 'failed',
      count,
    });
  }

  jobLeaseLost(): void {
    this.logger.warn({
      message: 'User deletion job is no longer owned by this worker',
      event: 'users_deletion_job_lease_lost',
      operation: JOB_OPERATION,
      result: 'lease_lost',
    });
  }

  jobError(error: unknown): void {
    this.logError(
      {
        message: 'User deletion job attempt threw',
        event: 'users_deletion_job_error',
        operation: JOB_OPERATION,
        result: 'error',
      },
      error,
    );
  }

  /** The job stays running: it is taken again when the lease expires. */
  jobStatusNotSaved(error: unknown): void {
    this.logError(
      {
        message: 'User deletion job status not saved',
        event: 'users_deletion_job_status_not_saved',
        operation: JOB_OPERATION,
        result: 'error',
      },
      error,
    );
  }

  tickFailed(error: unknown): void {
    this.logError(
      {
        message: 'User deletion tick failed',
        event: 'users_deletion_tick_failed',
        operation: JOB_OPERATION,
        result: 'error',
      },
      error,
    );
  }

  workerNotReady(): void {
    this.logger.error({
      message: 'User deletion worker is idle: not all user data has an eraser',
      event: 'users_deletion_worker_not_ready',
      operation: JOB_OPERATION,
      result: 'not_ready',
    });
  }

  tickHung(): void {
    this.logger.error({
      message: 'User deletion tick runs longer than the lease, later ticks are skipped',
      event: 'users_deletion_tick_hung',
      operation: JOB_OPERATION,
      result: 'hung',
    });
  }

  shutdownTimedOut(): void {
    this.logger.warn({
      message: 'Shutdown does not wait for the deletion tick any longer',
      event: 'users_deletion_shutdown_timeout',
      operation: JOB_OPERATION,
      result: 'timeout',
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

  /** No message: a driver message may hold SQL values. */
  private logError(fields: Record<string, string>, error: unknown): void {
    const event = {
      ...fields,
      category: isDatabaseUnavailable(error, this.db) ? 'database_unavailable' : 'unexpected',
      errorName: error instanceof Error ? error.constructor.name : typeof error,
      errorCode: errorCodeOf(error),
    };
    const stack = stackFramesOf(error);
    this.logger.error(event, ...(stack ? [stack] : []));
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
