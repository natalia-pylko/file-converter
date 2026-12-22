import { Injectable } from '@nestjs/common';

import { projectSafeProfile } from '../common/project-safe-profile';
import { UsersSettings } from '../common/users-settings';
import { UserListCursorCodec } from './cursor/user-list-cursor.codec';
import type { CursorState } from './cursor/user-list-cursor.types';
import { UserListResponseDto } from './dto/user-list-response.dto';
import { UserListRepository } from './user-list.repository';
import type { UserListInput } from './user-list.types';

/** One page of the list. `users@list` is already checked by the guard; the cursor gives no access. */
@Injectable()
export class UserListService {
  constructor(
    private readonly repository: UserListRepository,
    private readonly cursors: UserListCursorCodec,
    private readonly settings: UsersSettings,
  ) {}

  async list({ query, cursor }: UserListInput): Promise<UserListResponseDto> {
    const now = new Date();
    const from: CursorState | null =
      cursor === null ? null : this.cursors.decode(cursor, query, now);

    const { snapshotAt, rows } = await this.repository.findPage(
      query,
      from && { snapshotAt: from.snapshotAt, after: from.after },
    );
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
}
