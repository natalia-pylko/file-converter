import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { buildHistorySql } from './build-history-sql';
import type { HistoryPosition, HistoryQuery, HistoryRow } from './history.types';

/** Reads pages of `transformations`; writing stays with TransformationsRepository. */
@Injectable()
export class HistoryRepository {
  constructor(private readonly dataSource: DataSource) {}

  /** Up to `limit + 1` rows: the extra one only says that there is a next page. */
  findPage(
    userId: string,
    query: HistoryQuery,
    after: HistoryPosition | null,
  ): Promise<HistoryRow[]> {
    const { sql, params } = buildHistorySql(userId, query, after);
    return this.dataSource.query<HistoryRow[]>(sql, params);
  }
}
