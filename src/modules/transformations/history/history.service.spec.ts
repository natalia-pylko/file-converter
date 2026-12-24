import type { UsersService } from '../../users/users.service';
import { UserNotFoundException } from '../../users/users.exceptions';
import { StorageStatus } from '../storage-status.enum';
import { TransformationStatus } from '../transformation-status.enum';
import { TransformationType } from '../transformation-type.enum';

import { decodeHistoryCursor, encodeHistoryCursor } from './cursor/history-cursor';
import type { HistoryAudit } from './history.audit';
import { HistoryRateLimitedException, InvalidHistoryCursorException } from './history.exceptions';
import type { HistoryLimiter } from './history.limiter';
import type { HistoryRepository } from './history.repository';
import { TransformationHistoryService } from './history.service';
import type { HistoryPosition, HistoryQuery, HistoryRow } from './history.types';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const query: HistoryQuery = {
  limit: 2,
  type: null,
  sourceFormat: null,
  targetFormat: null,
  status: null,
  createdAtFrom: null,
  createdAtTo: null,
};
const input = { query, cursor: null };
const TARGET = 'a0000000-0000-4000-8000-000000000000';

const row = (n: number): HistoryRow => ({
  id: `${n}0000000-0000-4000-8000-000000000000`,
  type: TransformationType.File,
  sourceFormat: 'csv',
  targetFormat: 'json',
  status: TransformationStatus.Success,
  inputSize: 1,
  outputSize: 2,
  durationMs: 3,
  errorCode: null,
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  createdAtText: `2026-12-01T10:00:00.00000${n}Z`,
  storageStatus: StorageStatus.NotRequested,
  fileUntil: null,
});
const position = (n: number): HistoryPosition => ({
  createdAt: row(n).createdAtText,
  id: row(n).id,
});

describe('TransformationHistoryService', () => {
  let owned: Record<string, HistoryRow[]>;
  const findPage = jest.fn();
  const hit = jest.fn();
  const findStatusById = jest.fn();
  const audit = { listed: jest.fn(), failed: jest.fn() };
  const service = new TransformationHistoryService(
    { findPage } as unknown as HistoryRepository,
    { hit } as unknown as HistoryLimiter,
    { findStatusById } as unknown as UsersService,
    audit as unknown as HistoryAudit,
  );

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    jest.resetAllMocks();
    owned = {};
    findPage.mockImplementation((userId: string) => Promise.resolve(owned[userId] ?? []));
    hit.mockResolvedValue(undefined);
    findStatusById.mockResolvedValue({ id: TARGET, status: 'active' });
  });

  afterEach(() => jest.useRealTimers());

  it('cuts the extra row and points the cursor at the last shown one', async () => {
    owned.actor = [row(3), row(2), row(1)];

    const { items, nextCursor } = await service.listOwn('actor', input);

    expect(items.map((item) => item.id)).toEqual([row(3).id, row(2).id]);
    expect(decodeHistoryCursor(String(nextCursor), query)).toEqual(position(2));
  });

  it('ends the history when there is no extra row', async () => {
    owned.actor = [row(2), row(1)];

    const { items, nextCursor } = await service.listOwn('actor', input);

    expect(items).toHaveLength(2);
    expect(nextCursor).toBeNull();
  });

  it('answers an empty page for an empty history', async () => {
    await expect(service.listOwn('actor', input)).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(findPage).toHaveBeenCalledWith('actor', query, null);
  });

  it('continues from the position of the cursor', async () => {
    const cursor = encodeHistoryCursor(query, position(4));

    await service.listOwn('actor', { query, cursor });

    expect(findPage).toHaveBeenCalledWith('actor', query, position(4));
  });

  it('gives an administrator the history of the target, not their own', async () => {
    owned = { actor: [row(1)], [TARGET]: [row(2)] };

    const { items } = await service.listOfUser('actor', TARGET, input);

    expect(items.map((item) => item.id)).toEqual([row(2).id]);
    expect(findStatusById).toHaveBeenCalledWith(TARGET);
    expect(hit).toHaveBeenCalledWith('actor');
    expect(audit.listed).toHaveBeenCalledWith({
      actorUserId: 'actor',
      scope: 'admin',
      targetUserId: TARGET,
      input,
      itemCount: 1,
      hasNext: false,
      durationMs: 0,
    });
  });

  it('404 for a missing target, its history is not read', async () => {
    findStatusById.mockResolvedValue(null);

    await expect(service.listOfUser('actor', TARGET, input)).rejects.toBeInstanceOf(
      UserNotFoundException,
    );
    expect(findPage).not.toHaveBeenCalled();
  });

  it('404 for a target id that is not a UUID, without asking the database', async () => {
    await expect(service.listOfUser('actor', 'no-such-user', input)).rejects.toBeInstanceOf(
      UserNotFoundException,
    );
    expect(findStatusById).not.toHaveBeenCalled();
  });

  it('over the limit: 429 before the target and the history are read', async () => {
    hit.mockRejectedValue(new HistoryRateLimitedException(5));

    await expect(service.listOfUser('actor', TARGET, input)).rejects.toBeInstanceOf(
      HistoryRateLimitedException,
    );
    expect(findStatusById).not.toHaveBeenCalled();
    expect(findPage).not.toHaveBeenCalled();
  });

  it('400 for a bad cursor, reported with its problem', async () => {
    const bad = { query, cursor: 'bad' };

    const error: unknown = await service.listOwn('actor', bad).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(InvalidHistoryCursorException);
    expect(audit.failed).toHaveBeenCalledWith(
      { actorUserId: 'actor', scope: 'self', input: bad, durationMs: 0 },
      expect.objectContaining({ problem: 'format' }),
    );
    expect(findPage).not.toHaveBeenCalled();
  });
});
