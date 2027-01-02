import { Injectable, Logger } from '@nestjs/common';

import type { DeleteReport, SaveReport } from './result-storage.types';

const SAVE_LOG = {
  available: { level: 'log', event: 'transformation_file_saved', message: 'Result saved' },
  retry: {
    level: 'warn',
    event: 'transformation_file_save_retry',
    message: 'Result not saved yet',
  },
  error: { level: 'error', event: 'transformation_file_save_failed', message: 'Result not saved' },
} as const;

/** Never a key or a path. */
@Injectable()
export class ResultStorageAudit {
  private readonly logger = new Logger('Transformations');

  saved(report: SaveReport): void {
    const { level, event, message } = SAVE_LOG[report.result];
    this.logger[level]({ message, event, action: 'save', ...report });
  }

  deleted(report: DeleteReport): void {
    if (report.result === 'retry') {
      this.logger.warn({
        message: 'Stored result not deleted yet',
        event: 'transformation_file_delete_retry',
        action: 'delete',
        ...report,
      });
      return;
    }
    this.logger.log({
      message: 'Stored result deleted',
      event: 'transformation_file_deleted',
      action: 'delete',
      ...report,
    });
  }

  /** Copies that no row was waiting for. */
  abandonedRemoved(count: number): void {
    this.logger.warn({
      message: `Abandoned copies of results removed (${count})`,
      event: 'transformation_staging_abandoned_removed',
      count,
    });
  }

  tickFailed(errorCode: string): void {
    this.logger.error({
      message: `The background save of results failed: ${errorCode}`,
      event: 'transformation_file_save_tick_failed',
      errorCode,
    });
  }
}
