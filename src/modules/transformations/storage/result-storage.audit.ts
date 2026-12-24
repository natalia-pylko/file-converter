import { Injectable, Logger } from '@nestjs/common';

import type { SaveReport } from './result-storage.types';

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

  tickFailed(errorCode: string): void {
    this.logger.error({
      message: `The background save of results failed: ${errorCode}`,
      event: 'transformation_file_save_tick_failed',
      errorCode,
    });
  }
}
