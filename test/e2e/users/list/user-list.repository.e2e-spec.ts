import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { isStatementTimeout } from '@/core/database/postgres-errors';
import { utcText } from '@/core/database/utc-text';
import { buildPageSql } from '@/modules/users/list/build-page-sql';
import { UserListRepository } from '@/modules/users/list/user-list.repository';
import type { UserListSettings } from '@/modules/users/list/user-list.settings';
import type {
  UserListPosition,
  UserListQuery,
  UserListStart,
} from '@/modules/users/list/user-list.types';
import { UserStatus } from '@/modules/users/user-status.enum';

import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';

const DEFAULT_QUERY: UserListQuery = {
  limit: 20,
  sort: 'createdAt',
  order: 'desc',
  status: null,
  search: null,
};
const SORTS = [
  ['createdAt', 'desc'],
  ['createdAt', 'asc'],
  ['id', 'desc'],
  ['id', 'asc'],
] as const;

const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

describe('UserListRepository.findPage (e2e)', () => {
  let app: NestFastifyApplication;
  let db: DataSource;
  let repository: UserListRepository;

  const withTimeout = (source: DataSource, queryTimeoutMs: number) =>
    new UserListRepository(source, { queryTimeoutMs } as UserListSettings);

  const insert = (user: {
    id: string;
    createdAt?: string;
    email?: string;
    name?: string | null;
    status?: UserStatus;
  }) =>
    db.query(
      `INSERT INTO users (id, email, password_hash, status, display_name, created_at)
       VALUES ($1, $2, 'not-a-hash', $3, $4, COALESCE($5::timestamptz, now()))`,
      [
        user.id,
        user.email ?? `${user.id}@example.com`,
        user.status ?? UserStatus.Active,
        user.name ?? null,
        user.createdAt ?? null,
      ],
    );

  /** Follows the pages like the service does: the last shown row is where the next page starts. */
  const walk = async (query: UserListQuery): Promise<string[]> => {
    const ids: string[] = [];
    let from: UserListStart | null = null;
    for (let page = 0; page < 50; page += 1) {
      const { snapshotAt, rows } = await repository.findPage(query, from);
      expect(rows.length).toBeLessThanOrEqual(query.limit + 1);
      const shown = rows.slice(0, query.limit);
      ids.push(...shown.map((row) => row.profile.id));
      if (rows.length <= query.limit) return ids;
      from = { snapshotAt, after: shown[shown.length - 1].position };
    }
    throw new Error('The walk does not end');
  };
  const find = async (search: UserListQuery['search'], status: UserStatus | null = null) =>
    (await repository.findPage({ ...DEFAULT_QUERY, search, status }, null)).rows.map(
      (row) => row.profile.id,
    );

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DataSource);
    repository = withTimeout(db, 2000);
  });

  beforeEach(() => truncateTables(app, 'users'));

  afterAll(async () => {
    await truncateTables(app, 'users');
    await app.close();
  });

  it('gives an empty page and the database time when there are no users', async () => {
    const page = await repository.findPage(DEFAULT_QUERY, null);

    expect(page.rows).toEqual([]);
    expect(page.snapshotAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/);
  });

  it('selects the seven columns of the safe profile and the exact position', async () => {
    await insert({ id: uuid(1), createdAt: '2026-12-01T10:00:00.123456Z', name: 'Ana' });

    const { rows } = await repository.findPage(DEFAULT_QUERY, null);

    expect(rows).toEqual([
      {
        profile: {
          id: uuid(1),
          email: `${uuid(1)}@example.com`,
          displayName: 'Ana',
          photoKey: null,
          status: 'active',
          createdAt: new Date('2026-12-01T10:00:00.123Z'),
          updatedAt: expect.any(Date) as Date,
        },
        position: { createdAt: '2026-12-01T10:00:00.123456Z', id: uuid(1) },
      },
    ]);
  });

  describe('walking through the pages', () => {
    // Same time, one microsecond apart, one millisecond apart: a Date would mix these up.
    const users = [
      { id: uuid(5), createdAt: '2026-12-01T10:00:00.000000Z' },
      { id: uuid(2), createdAt: '2026-12-01T10:00:00.000000Z' },
      { id: uuid(7), createdAt: '2026-12-01T10:00:00.000000Z' },
      { id: uuid(1), createdAt: '2026-12-01T10:00:00.000001Z' },
      { id: uuid(6), createdAt: '2026-12-01T10:00:00.000002Z' },
      { id: uuid(3), createdAt: '2026-12-01T10:00:00.001000Z' },
      { id: uuid(4), createdAt: '2026-12-01T09:59:59.999999Z' },
    ];

    beforeEach(async () => {
      for (const user of users) await insert(user);
    });

    it.each(
      SORTS.flatMap(([sort, order]) => [1, 2, 3, 7].map((limit) => ({ sort, order, limit }))),
    )('shows every user once, in order: $sort $order by $limit', async ({ sort, order, limit }) => {
      const key = (u: (typeof users)[number]) => (sort === 'id' ? u.id : `${u.createdAt} ${u.id}`);
      const expected = [...users].sort((a, b) => (key(a) < key(b) ? -1 : 1)).map((u) => u.id);
      if (order === 'desc') expected.reverse();

      expect(await walk({ ...DEFAULT_QUERY, sort, order, limit })).toEqual(expected);
    });

    it.each(['asc', 'desc'] as const)(
      'leaves out users created at the snapshot or later, %s',
      async (order) => {
        const query = { ...DEFAULT_QUERY, limit: 1, order };
        const { snapshotAt, rows } = await repository.findPage(query, null);
        const before = snapshotAt.replace(/(\d{6})Z$/, (_, us: string) =>
          us === '000000' ? '000000Z' : `${String(Number(us) - 1).padStart(6, '0')}Z`,
        );
        await insert({ id: uuid(90), createdAt: snapshotAt });
        await db.query(
          `INSERT INTO users (id, email, password_hash, created_at)
           VALUES ($1, 'late@example.com', 'not-a-hash', $2::timestamptz + interval '1 second')`,
          [uuid(91), snapshotAt],
        );

        const next = await repository.findPage(
          { ...query, limit: 100 },
          { snapshotAt, after: rows[0].position },
        );
        expect(next.snapshotAt).toBe(snapshotAt);
        expect(next.rows).toHaveLength(users.length - 1);

        // The boundary is exact: one microsecond earlier is inside.
        if (before !== snapshotAt) {
          await insert({ id: uuid(92), createdAt: before });
          const all = await repository.findPage(
            { ...query, order: 'asc', limit: 100 },
            { snapshotAt, after: { createdAt: '2026-01-01T00:00:00.000000Z', id: uuid(0) } },
          );
          expect(all.rows.at(-1)?.profile.id).toBe(uuid(92));
        }
      },
    );
  });

  describe('search and filter', () => {
    it('finds an id exactly, and nothing for a q that is not a UUID', async () => {
      await insert({ id: uuid(1) });
      await insert({ id: uuid(2) });

      expect(await find({ by: 'id', q: uuid(1) })).toEqual([uuid(1)]);
      expect(await find({ by: 'id', q: '00000001' })).toEqual([]);
    });

    it('matches the beginning of an email; %, _ and \\ are ordinary characters', async () => {
      await insert({ id: uuid(1), email: 'ana.long@example.com' });
      await insert({ id: uuid(2), email: 'hanna@example.com' });
      await insert({ id: uuid(3), email: 'a%_x@example.com' });
      await insert({ id: uuid(4), email: 'a\\b@example.com' });

      expect(await find({ by: 'email', q: 'ana' })).toEqual([uuid(1)]);
      expect(await find({ by: 'email', q: 'a%_' })).toEqual([uuid(3)]);
      expect(await find({ by: 'email', q: 'a\\b' })).toEqual([uuid(4)]);
      expect(await find({ by: 'email', q: '%%%' })).toEqual([]);
      expect(await find({ by: 'email', q: '___' })).toEqual([]);
    });

    it('matches the beginning of a name in any case and Unicode form', async () => {
      await insert({ id: uuid(1), name: 'Ren\u00e9 One' });
      await insert({ id: uuid(2), name: 'REN\u00c9' });
      await insert({ id: uuid(3), name: 'rene\u0301 decomposed' });
      await insert({ id: uuid(4), name: 'Rene plain' });
      await insert({ id: uuid(5), name: '100% sure' });
      await insert({ id: uuid(6), name: null });

      expect((await find({ by: 'displayName', q: 'ren\u00e9' })).sort()).toEqual([
        uuid(1),
        uuid(2),
        uuid(3),
      ]);
      expect(await find({ by: 'displayName', q: '100%' })).toEqual([uuid(5)]);
      expect(await find({ by: 'displayName', q: '%%%' })).toEqual([]);
    });

    it('treats SQL in q as text', async () => {
      await insert({ id: uuid(1) });
      expect(await find({ by: 'displayName', q: "' OR 1=1 --" })).toEqual([]);
    });

    it.each(SORTS)('combines a status, a search and pages, %s %s', async (sort, order) => {
      for (let n = 1; n <= 6; n += 1) {
        await insert({
          id: uuid(n),
          email: `${n === 6 ? 'other' : 'team'}${n}@example.com`,
          status: n % 2 ? UserStatus.Blocked : UserStatus.Active,
          createdAt: '2026-12-01T10:00:00Z',
        });
      }
      const expected = [uuid(1), uuid(3), uuid(5)];
      if (order === 'desc') expected.reverse();

      const query: UserListQuery = {
        limit: 1,
        sort,
        order,
        status: UserStatus.Blocked,
        search: { by: 'email', q: 'team' },
      };
      expect(await walk(query)).toEqual(expected);
    });
  });

  describe('plans', () => {
    beforeEach(async () => {
      await db.query(
        `INSERT INTO users (email, password_hash, status, display_name, created_at)
         SELECT 'user' || n || '@example.com', 'not-a-hash',
                (CASE WHEN n % 10 = 0 THEN 'blocked' ELSE 'active' END)::user_status,
                'Name' || n, now() - n * interval '1 minute'
         FROM generate_series(1, 10000) AS n`,
      );
      await db.query('ANALYZE users');
    });

    interface PlanNode {
      'Index Name'?: string;
      Plans?: PlanNode[];
    }
    const indexesOf = async (
      changes: Partial<UserListQuery>,
      after: UserListPosition | null = null,
    ): Promise<string[]> => {
      const { sql, params } = buildPageSql(
        { ...DEFAULT_QUERY, ...changes },
        '2100-01-01T00:00:00.000000Z',
        after,
      );
      const [row] = await db.query<{ 'QUERY PLAN': { Plan: PlanNode }[] }[]>(
        `EXPLAIN (FORMAT JSON) ${sql}`,
        params,
      );
      const names = (node: PlanNode): string[] => [
        ...(node['Index Name'] ? [node['Index Name']] : []),
        ...(node.Plans ?? []).flatMap(names),
      ];
      return names(row['QUERY PLAN'][0].Plan);
    };

    it('every kind of query reads its own index', async () => {
      const blocked = UserStatus.Blocked;
      expect(await indexesOf({})).toEqual(['users_list_created_id_idx']);
      expect(await indexesOf({ order: 'asc' })).toEqual(['users_list_created_id_idx']);
      expect(await indexesOf({ sort: 'id' })).toEqual(['pk_users']);
      expect(await indexesOf({ status: blocked })).toEqual(['users_list_status_created_id_idx']);
      expect(await indexesOf({ status: blocked, sort: 'id' })).toEqual([
        'users_list_status_id_created_idx',
      ]);
      expect(await indexesOf({ search: { by: 'email', q: 'user123' } })).toEqual([
        'users_list_email_prefix_idx',
      ]);
      expect(await indexesOf({ search: { by: 'displayName', q: 'name123' } })).toEqual([
        'users_list_name_prefix_idx',
      ]);
    });

    it('a page from the middle of the list reads the same indexes', async () => {
      const [after] = await db.query<UserListPosition[]>(
        `SELECT id, ${utcText('created_at')} AS "createdAt" FROM users WHERE email = 'user5000@example.com'`,
      );
      const blocked = UserStatus.Blocked;
      expect(await indexesOf({}, after)).toEqual(['users_list_created_id_idx']);
      expect(await indexesOf({ order: 'asc' }, after)).toEqual(['users_list_created_id_idx']);
      expect(await indexesOf({ sort: 'id' }, after)).toEqual(['pk_users']);
      expect(await indexesOf({ status: blocked }, after)).toEqual([
        'users_list_status_created_id_idx',
      ]);
      expect(await indexesOf({ status: blocked, sort: 'id' }, after)).toEqual([
        'users_list_status_id_created_idx',
      ]);
    });
  });

  describe('timeout', () => {
    // One connection: whatever a page leaves behind, the next query sees.
    let single: DataSource;
    const timeoutLeft = async () => {
      const [row] = await single.query<{ statement_timeout: string }[]>('SHOW statement_timeout');
      return row.statement_timeout;
    };

    beforeEach(async () => {
      single = await new DataSource({ ...db.options, extra: { max: 1 } } as never).initialize();
    });

    afterEach(() => single.destroy());

    it('cancels a slow query and gives the connection back clean', async () => {
      const blocker = db.createQueryRunner();
      try {
        await blocker.startTransaction();
        await blocker.query('LOCK TABLE users IN ACCESS EXCLUSIVE MODE');

        const error: unknown = await withTimeout(single, 100)
          .findPage(DEFAULT_QUERY, null)
          .catch((e: unknown) => e);

        expect(isStatementTimeout(error)).toBe(true);
        expect(await timeoutLeft()).toBe('0');
      } finally {
        await blocker.rollbackTransaction();
        await blocker.release();
      }
    });

    it('leaves no timeout on the connection after a successful page either', async () => {
      await withTimeout(single, 1500).findPage(DEFAULT_QUERY, null);

      expect(await timeoutLeft()).toBe('0');
    });
  });
});
