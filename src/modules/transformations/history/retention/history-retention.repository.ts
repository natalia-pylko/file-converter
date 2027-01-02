import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

/** The only place that deletes old rows of `transformations`. */
@Injectable()
export class HistoryRetentionRepository {
  constructor(private readonly dataSource: DataSource) {}

  /** Deletes up to `batch` rows created before `before`, oldest first; returns how many. */
  async deleteOlderThan(before: Date, batch: number): Promise<number> {
    // SKIP LOCKED: another instance neither waits nor takes the same rows.
    const [, deleted] = await this.dataSource.query<[unknown[], number]>(
      `DELETE FROM transformations WHERE id IN (
         SELECT id FROM transformations WHERE created_at < $1
         ORDER BY created_at LIMIT $2 FOR UPDATE SKIP LOCKED)`,
      [before, batch],
    );
    return deleted;
  }
}
