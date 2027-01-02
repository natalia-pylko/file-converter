import { randomUUID } from 'node:crypto';

import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource, QueryFailedError } from 'typeorm';

import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import { HistoryRepository } from '@/modules/transformations/history/history.repository';
import { HistorySettings } from '@/modules/transformations/history/history.settings';

import { grant } from '../rbac/rbac-test-kit';
import {
  Actor,
  getAs,
  insertTarget,
  PERMISSION_DENIED,
  resetWorld,
  signIn,
  startViewApp,
  unknownId,
  USER_NOT_FOUND,
  ViewApp,
} from '../users/users-kit';

const OWNER = 'scn-history';
const AUDITOR = 'scn-history-any';
const LIMIT = 12;
const OWN_URL = '/api/transformations/history';
const adminUrl = (userId: string) => `/admin/users/${userId}/transformations/history`;

const ITEM_KEYS = [
  'createdAt',
  'durationMs',
  'errorCode',
  'fileExpiresAt',
  'hasStoredFile',
  'id',
  'inputSize',
  'outputSize',
  'sourceFormat',
  'status',
  'storageStatus',
  'targetFormat',
  'type',
];
const INVALID_CURSOR = {
  statusCode: 400,
  error: 'Bad Request',
  message: 'The cursor is invalid, start from the first page',
  code: 'invalid_cursor',
};

interface Item {
  id: string;
}
interface Page {
  items: Item[];
  nextCursor: string | null;
}
interface Row {
  createdAt?: string;
  type?: 'file' | 'image';
  sourceFormat?: string;
  targetFormat?: string;
  status?: 'success' | 'error';
}

describe('transformation history routes (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let actor: Actor;

  const insert = async (
    userId: string,
    {
      createdAt = '2026-06-01T12:00:00.000000Z',
      type = 'file',
      sourceFormat = 'csv',
      targetFormat = 'json',
      status = 'success',
    }: Row = {},
  ): Promise<string> => {
    const id = randomUUID();
    const failed = status === 'error';
    await app.get(DataSource).query(
      `INSERT INTO transformations (id, user_id, type, source_format, target_format, status,
         input_size, output_size, duration_ms, error_code, created_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, 10, $7, 15, $8, $9, $9)`,
      [
        id,
        userId,
        type,
        sourceFormat,
        targetFormat,
        status,
        failed ? null : 20,
        failed ? 'invalid_input' : null,
        createdAt,
      ],
    );
    return id;
  };

  const history = (
    params: Record<string, string> = {},
    as: Actor | undefined = actor,
    url = OWN_URL,
  ) => {
    const query = new URLSearchParams(params).toString();
    return getAs(app, `${url}${query ? `?${query}` : ''}`, as);
  };
  const pageOf = async (params: Record<string, string> = {}, as = actor, url = OWN_URL) => {
    const res = await history(params, as, url);
    expect(res.statusCode).toBe(200);
    return res.json<Page>();
  };
  const idsOf = async (params: Record<string, string>) =>
    (await pageOf(params)).items.map((item) => item.id);
  const auditor = () => signIn(app, 'auditor@example.com', [AUDITOR]);

  beforeAll(async () => {
    const settings = {
      windowMs: 60_000,
      limit: LIMIT,
      retentionDays: 90,
      retentionEnabled: false,
      retentionIntervalMs: 3_600_000,
    } as HistorySettings;
    world = await startViewApp({ overrides: [{ provide: HistorySettings, useValue: settings }] });
    app = world.app;
  });

  beforeEach(async () => {
    await resetWorld(app);
    await grant(app, OWNER, 'transformations', ['history']);
    await grant(app, AUDITOR, 'transformations', ['history_any']);
    actor = await signIn(app, 'owner@example.com', [OWNER]);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
    await world?.photos.cleanup();
  });

  describe('pages', () => {
    it('walks 25 operations in three pages, equal timestamps on a boundary included', async () => {
      const rows: { id: string; createdAt: string }[] = [];
      for (let n = 0; n < 25; n += 1) {
        // Positions 9-11 (newest first) share one instant; 19 and 20 differ by one microsecond.
        let createdAt = `2026-06-01T12:00:${String(59 - n).padStart(2, '0')}.000000Z`;
        if (n >= 9 && n <= 11) createdAt = '2026-06-01T12:00:50.000000Z';
        if (n === 19) createdAt = '2026-06-01T12:00:40.000002Z';
        if (n === 20) createdAt = '2026-06-01T12:00:40.000001Z';
        rows.push({ id: await insert(actor.id, { createdAt }), createdAt });
      }
      const expected = [...rows]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .map((row) => row.id);

      const sizes: number[] = [];
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Page = await pageOf({ limit: '10', ...(cursor && { cursor }) });
        sizes.push(page.items.length);
        seen.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
      } while (cursor && sizes.length < 5);

      expect(sizes).toEqual([10, 10, 5]);
      expect(seen).toEqual(expected);
    });

    it('answers an item with exactly thirteen fields', async () => {
      const id = await insert(actor.id, { status: 'error' });

      const page = await pageOf();

      expect(page.nextCursor).toBeNull();
      expect(Object.keys(page.items[0]).sort()).toEqual(ITEM_KEYS);
      expect(page.items[0]).toEqual({
        id,
        type: 'file',
        sourceFormat: 'csv',
        targetFormat: 'json',
        status: 'error',
        inputSize: 10,
        outputSize: null,
        durationMs: 15,
        errorCode: 'invalid_input',
        createdAt: '2026-06-01T12:00:00.000Z',
        storageStatus: 'not_requested',
        hasStoredFile: false,
        fileExpiresAt: null,
      });
    });

    it('answers the storage fields of a stored result, without its key', async () => {
      const id = await insert(actor.id);
      const key = randomUUID();
      await app.get(DataSource).query(
        `UPDATE transformations SET storage_status = 'available', stored_file_key = $2,
           stored_file_until = '2999-01-01T00:00:00.000Z' WHERE id = $1`,
        [id, key],
      );

      const res = await history();

      expect(res.json<Page>().items).toEqual([
        expect.objectContaining({
          id,
          storageStatus: 'available',
          hasStoredFile: true,
          fileExpiresAt: '2999-01-01T00:00:00.000Z',
        }),
      ]);
      expect(res.body).not.toContain(key);
    });

    it("never shows another user's operations, and userId is not a parameter", async () => {
      const otherId = await insertTarget(app, 'other@example.com');
      await insert(otherId);
      const own = await insert(actor.id);

      expect(await idsOf({})).toEqual([own]);
      expect((await history({ userId: otherId })).statusCode).toBe(400);
    });
  });

  describe('filters', () => {
    it('applies each filter and the period [from, to)', async () => {
      const csv = await insert(actor.id, { createdAt: '2026-06-01T00:00:00.000000Z' });
      const png = await insert(actor.id, {
        createdAt: '2026-06-02T00:00:00.000000Z',
        type: 'image',
        sourceFormat: 'png',
        targetFormat: 'jpeg',
      });
      const failed = await insert(actor.id, {
        createdAt: '2026-06-03T00:00:00.000000Z',
        status: 'error',
      });

      expect(await idsOf({ type: 'image' })).toEqual([png]);
      expect(await idsOf({ sourceFormat: 'csv' })).toEqual([failed, csv]);
      expect(await idsOf({ targetFormat: 'jpeg' })).toEqual([png]);
      expect(await idsOf({ status: 'error' })).toEqual([failed]);
      expect(await idsOf({ createdAtFrom: '2026-06-02T00:00:00Z' })).toEqual([failed, png]);
      expect(await idsOf({ createdAtTo: '2026-06-02T00:00:00Z' })).toEqual([csv]);
      expect(
        await idsOf({
          createdAtFrom: '2026-06-01T00:00:00Z',
          createdAtTo: '2026-06-03T00:00:00Z',
        }),
      ).toEqual([png, csv]);
      expect(await pageOf({ type: 'image', status: 'error' })).toEqual({
        items: [],
        nextCursor: null,
      });
    });

    it('400 for a cursor with another limit or filter, and for a damaged one', async () => {
      await insert(actor.id);
      await insert(actor.id);
      const { nextCursor } = await pageOf({ limit: '1' });
      const cursor = String(nextCursor);

      for (const params of [
        { limit: '2', cursor },
        { limit: '1', status: 'success', cursor },
        { limit: '1', cursor: `${cursor.slice(0, -4)}!!` },
      ] as Record<string, string>[]) {
        const res = await history(params);
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual(INVALID_CURSOR);
      }
    });
  });

  describe('access', () => {
    it('401 without a session on both routes', async () => {
      for (const url of [OWN_URL, adminUrl(actor.id)]) {
        const res = await app.inject({ method: 'GET', url });
        expect(res.statusCode).toBe(401);
      }
    });

    it('403 without transformations@history, also for a bad query; history is not read', async () => {
      const stranger = await signIn(app, 'stranger@example.com', [AUDITOR]);
      const findPage = jest.spyOn(app.get(HistoryRepository), 'findPage');

      for (const params of [{}, { limit: '0' }, { cursor: 'bad' }] as Record<string, string>[]) {
        const res = await history(params, stranger);
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual(PERMISSION_DENIED);
      }
      expect(findPage).not.toHaveBeenCalled();
    });

    it('403, never 404, without history_any: the right is checked before the target', async () => {
      const findPage = jest.spyOn(app.get(HistoryRepository), 'findPage');

      for (const userId of [actor.id, unknownId(), 'no-such-user']) {
        const res = await history({}, actor, adminUrl(userId));
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual(PERMISSION_DENIED);
      }
      expect(findPage).not.toHaveBeenCalled();
    });

    it('with history_any: the history of the target, not of the administrator', async () => {
      const admin = await auditor();
      await insert(admin.id);
      const id = await insert(actor.id);

      const page = await pageOf({}, admin, adminUrl(actor.id));

      expect(page.items.map((item) => item.id)).toEqual([id]);
    });

    it('with history_any: 404 for a missing user, also for an id that is not a UUID', async () => {
      const admin = await auditor();

      for (const userId of [unknownId(), 'no-such-user']) {
        const res = await history({}, admin, adminUrl(userId));
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual(USER_NOT_FOUND);
      }
      expect((await history({}, admin, adminUrl('a.b'))).statusCode).toBe(400);
    });
  });

  describe('limits', () => {
    it('429 over the limit, self and admin pages of one actor counted together', async () => {
      await grant(app, OWNER, 'transformations', ['history', 'history_any']);
      const other = await signIn(app, 'other@example.com', [OWNER]);
      for (let i = 0; i < LIMIT; i += 1) {
        const url = i % 2 ? adminUrl(other.id) : OWN_URL;
        expect((await history({}, actor, url)).statusCode).toBe(200);
      }

      const res = await history({ cursor: 'bad' });
      expect(res.statusCode).toBe(429);
      expect(res.json()).toMatchObject({ statusCode: 429, code: 'too_many_history_requests' });
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect((await history({}, other)).statusCode).toBe(200);
    });

    it('503 while the limit store is down: the history is not read', async () => {
      const findPage = jest.spyOn(app.get(HistoryRepository), 'findPage');
      jest
        .spyOn(app.get(FixedWindowLimiter), 'hit')
        .mockRejectedValue(new RedisUnavailableException());

      const res = await history();

      expect(res.statusCode).toBe(503);
      expect(res.json()).not.toHaveProperty('items');
      expect(findPage).not.toHaveBeenCalled();
    });

    it.each([
      ['the database is down', 'ECONNREFUSED'],
      ['the query took too long', '57014'],
    ])('503 without items when %s', async (_case, code) => {
      jest
        .spyOn(app.get(HistoryRepository), 'findPage')
        .mockRejectedValue(
          new QueryFailedError('SELECT', [], Object.assign(new Error('failed'), { code })),
        );

      const res = await history();

      expect(res.statusCode).toBe(503);
      expect(res.json()).not.toHaveProperty('items');
    });
  });
});
