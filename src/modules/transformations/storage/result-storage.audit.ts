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
    this.logger.log({
      message: 'Stored results deleted',
      event: 'transformation_file_deleted',
      action: 'delete',
      ...report,
    });
  }

  deleteRetried(report: { userId: string; transformationId: string; errorCode: string }): void {
    this.logger.warn({
      message: 'Expired result not deleted yet',
      event: 'transformation_file_delete_retry',
      action: 'delete',
      ...report,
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
