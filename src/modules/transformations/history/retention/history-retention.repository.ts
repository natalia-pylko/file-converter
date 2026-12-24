import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Transactional } from 'typeorm-transactional';

import type { StoredRow } from '../../storage/result-storage.types';

/** The only place that deletes old rows of `transformations`. */
@Injectable()
export class HistoryRetentionRepository {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Deletes up to `batch` rows created before `before`, oldest first; without the ids of `skip`.
   * A row with a key that `beforeDelete` did not clear is `kept` for the next run.
   */
  @Transactional()
  async deleteOlderThan(
    before: Date,
    batch: number,
    skip: readonly string[],
    beforeDelete: (rows: StoredRow[]) => Promise<ReadonlySet<string>>,
  ): Promise<{ found: number; deleted: number; kept: string[] }> {
    // SKIP LOCKED: skips a row being written and the rows another instance took.
    const rows = await this.dataSource.manager.query<StoredRow[]>(
      `SELECT "id", "user_id" AS "userId", "output_size" AS "size", "stored_file_key" AS "key", "storage_status" AS "storageStatus"
       FROM "transformations" WHERE "created_at" < $1 AND "id" <> ALL($3::uuid[])
       ORDER BY "created_at" LIMIT $2 FOR UPDATE SKIP LOCKED`,
      [before, batch, skip],
    );
    if (rows.length === 0) return { found: 0, deleted: 0, kept: [] };
    const cleared = await beforeDelete(rows);
    const isCleared = (row: StoredRow) => row.key === null || cleared.has(row.key);
    const doomed = rows.filter(isCleared);
    const kept = rows.filter((row) => !isCleared(row)).map((row) => row.id);
    if (doomed.length === 0) return { found: rows.length, deleted: 0, kept };
    const [, deleted] = await this.dataSource.manager.query<[unknown[], number]>(
      `DELETE FROM "transformations" WHERE "id" = ANY($1)`,
      [doomed.map((row) => row.id)],
    );
    return { found: rows.length, deleted, kept };
  }
}
