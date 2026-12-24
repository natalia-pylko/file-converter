import { Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';

import { UserNotFoundException } from '@/modules/users/users.exceptions';
import { UsersService } from '@/modules/users/users.service';

import { decodeHistoryCursor, encodeHistoryCursor } from './cursor/history-cursor';
import { HistoryResponseDto } from './dto/history-response.dto';
import { HistoryAudit } from './history.audit';
import { HistoryLimiter } from './history.limiter';
import { HistoryRepository } from './history.repository';
import type { HistoryInput, HistoryRequest } from './history.types';
import { projectHistoryItem } from './project-history-item';

/** One page of a conversion history. The permission is already checked by the guard. */
@Injectable()
export class TransformationHistoryService {
  constructor(
    private readonly repository: HistoryRepository,
    private readonly limiter: HistoryLimiter,
    private readonly users: UsersService,
    private readonly audit: HistoryAudit,
  ) {}

  listOwn(actorUserId: string, input: HistoryInput): Promise<HistoryResponseDto> {
    return this.list({ actorUserId, scope: 'self', input });
  }

  listOfUser(
    actorUserId: string,
    targetUserId: string,
    input: HistoryInput,
  ): Promise<HistoryResponseDto> {
    return this.list({ actorUserId, scope: 'admin', targetUserId, input });
  }

  private async list(request: HistoryRequest): Promise<HistoryResponseDto> {
    const started = Date.now();
    try {
      // First of all: guessing target ids and cursors is limited too.
      await this.limiter.hit(request.actorUserId);
      const page = await this.readPage(request);
      this.audit.listed({
        ...request,
        itemCount: page.items.length,
        hasNext: page.nextCursor !== null,
        durationMs: Date.now() - started,
      });
      return page;
    } catch (error) {
      this.audit.failed({ ...request, durationMs: Date.now() - started }, error);
      throw error;
    }
  }

  private async readPage({
    actorUserId,
    targetUserId,
    input: { query, cursor },
  }: HistoryRequest): Promise<HistoryResponseDto> {
    // A non-UUID id is no user; asking Postgres for it would be a 500.
    if (
      targetUserId !== undefined &&
      !(isUUID(targetUserId) && (await this.users.findStatusById(targetUserId)))
    ) {
      throw new UserNotFoundException();
    }
    const after = cursor === null ? null : decodeHistoryCursor(cursor, query);

    const rows = await this.repository.findPage(targetUserId ?? actorUserId, query, after);
    const shown = rows.slice(0, query.limit);
    const last = shown.at(-1);
    const now = new Date();
    return {
      items: shown.map((row) => projectHistoryItem(row, now)),
      nextCursor:
        last && rows.length > query.limit
          ? encodeHistoryCursor(query, { createdAt: last.createdAtText, id: last.id })
          : null,
    };
  }
}
