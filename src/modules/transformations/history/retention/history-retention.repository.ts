import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Transactional } from 'typeorm-transactional';

import type { StoredRow } from '../../storage/result-storage.types';

/** The only place that deletes old rows of `transformations`. */
@Injectable()
export class HistoryRetentionRepository {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Deletes up to `batch` rows created before `before`, oldest first; returns how many.
   * A row with a key that `beforeDelete` did not clear waits for the next run.
   */
  @Transactional()
  async deleteOlderThan(
    before: Date,
    batch: number,
    beforeDelete: (rows: StoredRow[]) => Promise<ReadonlySet<string>>,
  ): Promise<number> {
    // SKIP LOCKED: skips a row being written and the rows another instance took.
    const rows = await this.dataSource.manager.query<(StoredRow & { id: string })[]>(
      `SELECT "id", "stored_file_key" AS "key", "storage_status" AS "storageStatus"
       FROM "transformations" WHERE "created_at" < $1
       ORDER BY "created_at" LIMIT $2 FOR UPDATE SKIP LOCKED`,
      [before, batch],
    );
    if (rows.length === 0) return 0;
    const cleared = await beforeDelete(rows);
    const doomed = rows.filter((row) => row.key === null || cleared.has(row.key));
    if (doomed.length === 0) return 0;
    const [, deleted] = await this.dataSource.manager.query<[unknown[], number]>(
      `DELETE FROM "transformations" WHERE "id" = ANY($1)`,
      [doomed.map((row) => row.id)],
    );
    return deleted;
  }
}
