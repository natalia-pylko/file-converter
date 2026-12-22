import { Injectable } from '@nestjs/common';

import { projectSafeProfile } from '../common/project-safe-profile';
import { UsersSettings } from '../common/users-settings';
import { UserListCursorCodec } from './cursor/user-list-cursor.codec';
import type { CursorState } from './cursor/user-list-cursor.types';
import { UserListResponseDto } from './dto/user-list-response.dto';
import { UserListAudit } from './user-list.audit';
import { UserListLimiter } from './user-list.limiter';
import { UserListRepository } from './user-list.repository';
import { UserListSettings } from './user-list.settings';
import type { UserListInput, UserListPage } from './user-list.types';

/** One page of the list. `users@list` is already checked by the guard; the cursor gives no access. */
@Injectable()
export class UserListService {
  constructor(
    private readonly repository: UserListRepository,
    private readonly cursors: UserListCursorCodec,
    private readonly limiter: UserListLimiter,
    private readonly audit: UserListAudit,
    private readonly listSettings: UserListSettings,
    private readonly settings: UsersSettings,
  ) {}

  async list(actorUserId: string, input: UserListInput): Promise<UserListResponseDto> {
    const started = Date.now();
    try {
      // Before the cursor: guessing signatures is limited too.
      await this.limiter.hit(actorUserId);
      const page = await this.readPage(actorUserId, input);
      this.audit.listed(actorUserId, input, {
        itemCount: page.items.length,
        hasNext: page.nextCursor !== null,
        durationMs: Date.now() - started,
      });
      return page;
    } catch (error) {
      this.audit.failed(actorUserId, input, error);
      throw error;
    }
  }

  private async readPage(actorUserId: string, input: UserListInput): Promise<UserListResponseDto> {
    const { query, cursor } = input;
    const now = new Date();
    const from = cursor === null ? null : this.cursors.decode(cursor, query, now);

    const { snapshotAt, rows } = await this.queryPage(actorUserId, input, from);
    const shown = rows.slice(0, query.limit);
    const last = shown.at(-1);
    return {
      items: shown.map(({ profile }) =>
        projectSafeProfile(profile, this.settings.publicApiBaseUrl),
      ),
      nextCursor:
        last && rows.length > query.limit
          ? this.cursors.encode(query, {
              snapshotAt,
              issuedAt: from?.issuedAt ?? now,
              after: last.position,
            })
          : null,
    };
  }

  private async queryPage(
    actorUserId: string,
    input: UserListInput,
    from: CursorState | null,
  ): Promise<UserListPage> {
    const started = Date.now();
    const page = await this.repository.findPage(
      input.query,
      from && { snapshotAt: from.snapshotAt, after: from.after },
    );
    const queryMs = Date.now() - started;
    if (queryMs > this.listSettings.slowQueryMs) {
      this.audit.slowQuery(actorUserId, input, queryMs);
    }
    return page;
  }
}
