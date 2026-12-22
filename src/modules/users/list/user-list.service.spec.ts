import { KeyedHmac } from '@/core/crypto/keyed-hmac';

import type { UsersSettings } from '../common/users-settings';
import { UserStatus } from '../user-status.enum';
import { UserListCursorCodec } from './cursor/user-list-cursor.codec';
import { InvalidCursorException } from './user-list.exceptions';
import type { UserListRepository } from './user-list.repository';
import { UserListService } from './user-list.service';
import type { UserListSettings } from './user-list.settings';
import type { UserListQuery, UserListRow } from './user-list.types';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const SNAPSHOT = '2026-12-22T10:00:00.000321Z';
const query: UserListQuery = {
  limit: 2,
  sort: 'createdAt',
  order: 'desc',
  status: null,
  search: null,
};

const row = (n: number): UserListRow => {
  const id = `${n}0000000-0000-4000-8000-000000000000`;
  return {
    profile: {
      id,
      email: `u${n}@example.com`,
      displayName: null,
      photoKey: 'secret-key.webp',
      status: UserStatus.Active,
      createdAt: NOW,
      updatedAt: NOW,
    },
    position: { createdAt: `2026-12-01T10:00:00.00000${n}Z`, id },
  };
};

describe('UserListService', () => {
  const findPage = jest.fn();
  const codec = new UserListCursorCodec({
    cursorKeys: new Map([['k1', new KeyedHmac('cursor-key-of-at-least-32-bytes-long')]]),
    activeKid: 'k1',
  } as unknown as UserListSettings);
  const service = new UserListService({ findPage } as unknown as UserListRepository, codec, {
    publicApiBaseUrl: 'https://api.example.com',
  } as UsersSettings);
  const page = (...rows: UserListRow[]) =>
    findPage.mockResolvedValue({ snapshotAt: SNAPSHOT, rows });

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    findPage.mockReset();
  });

  afterEach(() => jest.useRealTimers());

  it('cuts the extra row and points the cursor at the last shown one', async () => {
    page(row(3), row(2), row(1));

    const { items, nextCursor } = await service.list({ query, cursor: null });

    expect(findPage).toHaveBeenCalledWith(query, null);
    expect(items.map((item) => item.email)).toEqual(['u3@example.com', 'u2@example.com']);
    expect(codec.decode(String(nextCursor), query, NOW)).toEqual({
      snapshotAt: SNAPSHOT,
      issuedAt: NOW,
      after: row(2).position,
    });
  });

  it.each([[[]], [[row(1)]], [[row(2), row(1)]]])(
    'ends the list when there is no extra row (%#)',
    async (rows) => {
      page(...rows);

      const result = await service.list({ query, cursor: null });

      expect(result.items).toHaveLength(rows.length);
      expect(result.nextCursor).toBeNull();
      expect(findPage).toHaveBeenCalledTimes(1);
    },
  );

  it('answers with the safe profile, never the row', async () => {
    page(row(1));

    const { items } = await service.list({ query, cursor: null });

    expect(items[0].photoUrl).toContain('https://api.example.com/users/');
    expect(JSON.stringify(items)).not.toContain('secret-key');
  });

  it('continues from the cursor and does not prolong its 15 minutes', async () => {
    const issuedAt = new Date(NOW.getTime() - 14 * 60_000);
    const cursor = codec.encode(query, { snapshotAt: SNAPSHOT, issuedAt, after: row(4).position });
    page(row(3), row(2), row(1));

    const { nextCursor } = await service.list({ query, cursor });

    expect(findPage).toHaveBeenCalledWith(query, {
      snapshotAt: SNAPSHOT,
      after: row(4).position,
    });
    expect(codec.decode(String(nextCursor), query, NOW).issuedAt).toEqual(issuedAt);
  });

  it('refuses a bad cursor before touching the database', async () => {
    page(row(1));

    await expect(service.list({ query, cursor: 'bad' })).rejects.toBeInstanceOf(
      InvalidCursorException,
    );
    expect(findPage).not.toHaveBeenCalled();
  });
});
