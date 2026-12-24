import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Transactional } from 'typeorm-transactional';

import { StorageStatus } from '../storage-status.enum';
import type { PendingRow, SaveOutcome } from './result-storage.types';

/** The queue of the background write: the rows with `storage_status = 'pending'`. */
@Injectable()
export class ResultSaveRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * In one transaction: locks one pending row (SKIP LOCKED), runs `work`, writes its outcome.
   * False: nothing pending.
   */
  @Transactional()
  async processNextPending(work: (row: PendingRow) => Promise<SaveOutcome>): Promise<boolean> {
    const [row] = await this.dataSource.manager.query<PendingRow[]>(
      `SELECT "id", "user_id" AS "userId", "stored_file_key" AS "key",
              "completed_at" AS "completedAt", "output_size" AS "outputSize"
       FROM "transformations" WHERE "storage_status" = $1
       ORDER BY "completed_at" LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [StorageStatus.Pending],
    );
    if (!row) return false;

    const outcome = await work(row);
    if (outcome.status === 'available') {
      await this.dataSource.manager.query(
        `UPDATE "transformations" SET "storage_status" = $2, "stored_file_until" = $3
         WHERE "id" = $1`,
        [row.id, StorageStatus.Available, outcome.until],
      );
    } else if (outcome.status === 'error') {
      await this.dataSource.manager.query(
        `UPDATE "transformations"
         SET "storage_status" = $2, "stored_file_key" = NULL, "storage_error_code" = $3
         WHERE "id" = $1`,
        [row.id, StorageStatus.Error, outcome.code],
      );
    }
    return true;
  }
}
