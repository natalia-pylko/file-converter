import { Injectable, Logger } from '@nestjs/common';

/** Table and count only: never ids, addresses or secrets of the deleted attempts. */
@Injectable()
export class ChallengeRetentionAudit {
  private readonly logger = new Logger('ChallengeRetention');

  deleted(table: string, count: number, durationMs: number): void {
    this.logger.log({
      message: `Old attempts deleted from ${table} (${count})`,
      event: 'challenge_retention_deleted',
      result: 'ok',
      table,
      count,
      durationMs,
    });
  }

  failed(table: string, errorCode: string): void {
    this.logger.error({
      message: `Attempt retention failed for ${table}`,
      event: 'challenge_retention_failed',
      result: 'error',
      table,
      errorCode,
    });
  }
}
