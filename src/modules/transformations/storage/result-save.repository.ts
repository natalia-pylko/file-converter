import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Transactional } from 'typeorm-transactional';

import { StorageStatus } from '../storage-status.enum';
import type { ExpiredRow, PendingRow, SaveOutcome } from './result-storage.types';

/** The rows the background task works on: `pending` to write, `available` past their term. */
@Injectable()
export class ResultSaveRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * In one transaction: locks one pending row (SKIP LOCKED), runs `work`, writes its outcome.
   * False: nothing pending beyond `skip`.
   */
  @Transactional()
  async processNextPending(
    skip: readonly string[],
    work: (row: PendingRow) => Promise<SaveOutcome>,
  ): Promise<boolean> {
    const [row] = await this.dataSource.manager.query<PendingRow[]>(
      `SELECT "id", "user_id" AS "userId", "stored_file_key" AS "key",
              "completed_at" AS "completedAt", "output_size" AS "outputSize"
       FROM "transformations" WHERE "storage_status" = $1 AND "id" <> ALL($2::uuid[])
       ORDER BY "completed_at" LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [StorageStatus.Pending, skip],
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

  /** Those of `keys` whose row still waits for its write. */
  async findPendingKeys(keys: readonly string[]): Promise<Set<string>> {
    const rows = await this.dataSource.query<{ key: string }[]>(
      `SELECT "stored_file_key" AS "key" FROM "transformations"
       WHERE "storage_status" = $1 AND "stored_file_key" = ANY($2)`,
      [StorageStatus.Pending, keys],
    );
    return new Set(rows.map(({ key }) => key));
  }

  /**
   * The same for one `available` row past its term: `deleted` makes it `error`/`expired`.
   * False: nothing expired beyond `skip`.
   */
  @Transactional()
  async processNextExpired(
    now: Date,
    skip: readonly string[],
    work: (row: ExpiredRow) => Promise<'deleted' | 'retry'>,
  ): Promise<boolean> {
    const [row] = await this.dataSource.manager.query<ExpiredRow[]>(
      `SELECT "id", "user_id" AS "userId", "stored_file_key" AS "key", "output_size" AS "size"
       FROM "transformations" WHERE "storage_status" = $1 AND "stored_file_until" <= $2
         AND "id" <> ALL($3::uuid[])
       ORDER BY "stored_file_until" LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [StorageStatus.Available, now, skip],
    );
    if (!row) return false;

    if ((await work(row)) === 'deleted') {
      await this.dataSource.manager.query(
        `UPDATE "transformations"
         SET "storage_status" = $2, "stored_file_key" = NULL, "stored_file_until" = NULL,
             "storage_error_code" = 'expired'
         WHERE "id" = $1`,
        [row.id, StorageStatus.Error],
      );
    }
    return true;
  }
}
