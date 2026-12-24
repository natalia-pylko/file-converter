import { Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';

import { utcText } from '@/core/database/utc-text';

import type { ProfileRow } from '../users.types';
import { buildPageSql } from './build-page-sql';
import { UserListSettings } from './user-list.settings';
import type { UserListPage, UserListQuery, UserListStart } from './user-list.types';

/** Reads pages of `users`; writing stays with UsersService. */
@Injectable()
export class UserListRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: UserListSettings,
  ) {}

  /** `from` null = first page: the database clock sets the boundary of the whole walk. */
  findPage(query: UserListQuery, from: UserListStart | null): Promise<UserListPage> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      // `true` = until the end of this transaction, so the pooled connection stays clean.
      const [{ now }] = await manager.query<{ now: string }[]>(
        `SELECT ${utcText('clock_timestamp()')} AS now, set_config('statement_timeout', $1, true)`,
        [String(this.settings.queryTimeoutMs)],
      );
      const snapshotAt = from?.snapshotAt ?? now;
      // Allowed by the contract, but no user has such an id, and Postgres would fail on the cast.
      if (query.search?.by === 'id' && !isUUID(query.search.q)) return { snapshotAt, rows: [] };

      const { sql, params } = buildPageSql(query, snapshotAt, from?.after ?? null);
      const rows = await manager.query<(ProfileRow & { createdAtText: string })[]>(sql, params);
      return {
        snapshotAt,
        rows: rows.map(({ createdAtText, ...profile }) => ({
          profile,
          position: { createdAt: createdAtText, id: profile.id },
        })),
      };
    });
  }
}
