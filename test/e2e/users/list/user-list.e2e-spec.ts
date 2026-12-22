import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { QueryFailedError } from 'typeorm';

import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import { FixedWindowLimiter } from '@/modules/users/common/fixed-window.limiter';
import { PhotoStorage } from '@/modules/users/common/photo-storage';
import { UserListCursorCodec } from '@/modules/users/list/cursor/user-list-cursor.codec';
import { UserListLimiter } from '@/modules/users/list/user-list.limiter';
import { UserListRepository } from '@/modules/users/list/user-list.repository';
import { UserListSettings } from '@/modules/users/list/user-list.settings';
import type { UserListQuery } from '@/modules/users/list/user-list.types';

import { grant, unassignRole } from '../../rbac/rbac-test-kit';
import {
  Actor,
  getAs,
  insertTarget,
  PERMISSION_DENIED,
  PROFILE_KEYS,
  READER_ANY,
  resetWorld,
  setStatus,
  signIn,
  startViewApp,
  ViewApp,
} from '../users-kit';

/** Any role with `users@list` will do: the name `admin` is never checked. */
const LISTER = 'scn-lister';
const INVALID_CURSOR = {
  statusCode: 400,
  error: 'Bad Request',
  message: 'The cursor is invalid or expired, start from the first page',
  code: 'invalid_cursor',
};
const DEFAULT_QUERY: UserListQuery = {
  limit: 20,
  sort: 'createdAt',
  order: 'desc',
  status: null,
  search: null,
};

interface Item {
  id: string;
  email: string;
  displayName: string | null;
  photoUrl: string | null;
  status: string;
}
interface Page {
  items: Item[];
  nextCursor: string | null;
}

describe('GET /admin/users (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let actor: Actor;

  const list = (params: Record<string, string> = {}, as: Actor | undefined = actor) => {
    const query = new URLSearchParams(params).toString();
    return getAs(app, `/admin/users${query ? `?${query}` : ''}`, as);
  };
  const pageOf = async (params: Record<string, string> = {}): Promise<Page> => {
    const res = await list(params);
    expect(res.statusCode).toBe(200);
    return res.json<Page>();
  };
  const emails = (page: Page) => page.items.map((item) => item.email);
  const insertMany = async (count: number) => {
    for (let n = 1; n <= count; n += 1) await insertTarget(app, `t${n}@example.com`);
  };

  beforeAll(async () => {
    world = await startViewApp();
    app = world.app;
  });

  beforeEach(async () => {
    await resetWorld(app);
    await grant(app, LISTER, 'users', ['list']);
    actor = await signIn(app, 'lister@example.com', [LISTER]);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app.close();
    await world.photos.cleanup();
  });

  describe('access', () => {
    it('401 without a session', async () => {
      const res = await app.inject({ method: 'GET', url: '/admin/users' });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ code: 'invalid_session' });
    });

    it('401 when the actor is blocked now', async () => {
      await setStatus(app, actor.id, 'blocked');
      const res = await list();
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ code: 'invalid_session' });
    });

    it('403 without users@list, also for a bad query, and users are not read', async () => {
      const readAny = await signIn(app, 'any@example.com', [READER_ANY]);
      const findPage = jest.spyOn(app.get(UserListRepository), 'findPage');

      for (const params of [{}, { limit: '0' }, { cursor: 'bad' }] as Record<string, string>[]) {
        const res = await list(params, readAny);
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual(PERMISSION_DENIED);
      }
      expect(findPage).not.toHaveBeenCalled();
    });

    it('a cursor gives no access: the right taken between pages closes the next one', async () => {
      await insertMany(2);
      const { nextCursor } = await pageOf({ limit: '1' });
      await unassignRole(app, actor.id, LISTER);

      const res = await list({ limit: '1', cursor: String(nextCursor) });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
    });
  });

  describe('items', () => {
    it('shows all five statuses with exactly seven fields and never calls the storage', async () => {
      const read = jest.spyOn(app.get(PhotoStorage), 'read');
      for (const status of ['pending', 'active', 'blocked', 'deleting', 'deleted']) {
        await insertTarget(app, `${status}@example.com`, {
          status,
          displayName: 'Ana P\u00e9rez',
          photoKey: `${status}-secret-key.webp`,
        });
      }

      const res = await list();
      const byEmail = new Map(res.json<Page>().items.map((item) => [item.email, item]));

      expect(byEmail.size).toBe(6);
      for (const item of byEmail.values()) expect(Object.keys(item).sort()).toEqual(PROFILE_KEYS);
      for (const status of ['pending', 'active', 'blocked']) {
        const item = byEmail.get(`${status}@example.com`);
        expect(item).toMatchObject({ status, displayName: 'Ana P\u00e9rez' });
        expect(item?.photoUrl).toContain(`/users/${item?.id}/photo?v=`);
      }
      expect(byEmail.get('deleting@example.com')).toMatchObject({
        status: 'deleting',
        displayName: 'Ana P\u00e9rez',
        photoUrl: null,
      });
      expect(byEmail.get('deleted@example.com')).toMatchObject({
        status: 'deleted',
        displayName: null,
        photoUrl: null,
      });
      expect(res.body).not.toMatch(/secret-key|password|photoKey/);
      expect(read).not.toHaveBeenCalled();
    });

    it('an empty result is 200 with an empty page, not 404', async () => {
      expect(await pageOf({ searchBy: 'email', q: 'nobody' })).toEqual({
        items: [],
        nextCursor: null,
      });
      expect(await pageOf({ searchBy: 'id', q: 'not_a-uuid' })).toEqual({
        items: [],
        nextCursor: null,
      });
    });

    it('applies search, status, sort and order from the query', async () => {
      await insertTarget(app, 'team.b@example.com', { status: 'blocked' });
      await insertTarget(app, 'team.a@example.com', { status: 'blocked' });
      await insertTarget(app, 'team.c@example.com');

      const page = await pageOf({
        searchBy: 'email',
        q: ' TEAM. ',
        status: 'blocked',
        sort: 'createdAt',
        order: 'asc',
      });
      expect(emails(page)).toEqual(['team.b@example.com', 'team.a@example.com']);

      const byId = await pageOf({ sort: 'id', order: 'asc' });
      const ids = byId.items.map((item) => item.id);
      expect(ids).toEqual([...ids].sort());
    });
  });

  describe('pages', () => {
    it('walks to the end: every user once, newest first', async () => {
      await insertMany(4);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Page = await pageOf({ limit: '2', ...(cursor && { cursor }) });
        seen.push(...emails(page));
        cursor = page.nextCursor;
      } while (cursor && seen.length < 10);

      expect(seen).toEqual([
        't4@example.com',
        't3@example.com',
        't2@example.com',
        't1@example.com',
        'lister@example.com',
      ]);
    });

    it('exactly `limit` users are one page: no empty page after it', async () => {
      await insertMany(1);
      const page = await pageOf({ limit: '2' });
      expect(page.items).toHaveLength(2);
      expect(page.nextCursor).toBeNull();
    });

    it('somebody registered during the walk is not in it, even in asc', async () => {
      await insertMany(2);
      const first = await pageOf({ limit: '1', order: 'asc' });
      await insertTarget(app, 'late@example.com');

      const second = await pageOf({
        limit: '1',
        order: 'asc',
        cursor: String(first.nextCursor),
      });
      const third = await pageOf({ limit: '1', order: 'asc', cursor: String(second.nextCursor) });

      expect(emails(third)).toEqual(['t2@example.com']);
      expect(third.nextCursor).toBeNull();
      expect(emails(await pageOf({ order: 'asc' }))).toContain('late@example.com');
    });

    it('a user who left the filter between the pages is skipped, the rest stay in place', async () => {
      const ids: string[] = [];
      for (const n of [1, 2, 3]) {
        ids.push(await insertTarget(app, `b${n}@example.com`, { status: 'blocked' }));
      }
      const params = { limit: '1', status: 'blocked' };
      const first = await pageOf(params);
      await setStatus(app, ids[1], 'deleted');

      const second = await pageOf({ ...params, cursor: String(first.nextCursor) });
      expect(emails(first)).toEqual(['b3@example.com']);
      expect(emails(second)).toEqual(['b1@example.com']);
      expect(second.nextCursor).toBeNull();
    });

    it('an anonymized user keeps the place in the walk', async () => {
      await insertMany(2);
      const first = await pageOf({ limit: '1' });
      const { id } = (await pageOf({ searchBy: 'email', q: 't1@' })).items[0];
      await setStatus(app, id, 'deleted');

      const second = await pageOf({ limit: '1', cursor: String(first.nextCursor) });
      expect(second.items[0]).toMatchObject({ id, status: 'deleted' });
    });
  });

  describe('400', () => {
    const raw = (query: string) => getAs(app, `/admin/users?${query}`, actor);

    it.each(['page=2', 'limit=5&limit=5', 'limit=101', 'limit=', 'q=ana', 'sort=password_hash'])(
      'rejects ?%s',
      async (query) => {
        const res = await raw(query);
        expect(res.statusCode).toBe(400);
        expect(res.json<{ code?: string }>().code).toBeUndefined();
      },
    );

    it('does not repeat an unknown parameter: it may be an email', async () => {
      const res = await raw('ana@example.com=1');
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('ana');
    });

    it('invalid_cursor when any other parameter changes', async () => {
      await insertMany(3);
      const params = { limit: '1', searchBy: 'email', q: 'example', status: 'active' };
      const cursor = app.get(UserListCursorCodec).encode(
        {
          ...DEFAULT_QUERY,
          limit: 1,
          status: 'active' as UserListQuery['status'],
          search: { by: 'email', q: 'example' },
        },
        {
          snapshotAt: '2026-12-22T10:00:00.000000Z',
          issuedAt: new Date(),
          after: { createdAt: '2026-12-22T09:00:00.000000Z', id: actor.id },
        },
      );
      expect((await list({ ...params, cursor })).statusCode).toBe(200);

      for (const changed of [
        { limit: '2' },
        { searchBy: 'displayName' },
        { q: 'exampl' },
        { status: 'blocked' },
        { sort: 'id' },
        { order: 'asc' },
      ] as Record<string, string>[]) {
        const res = await list({ ...params, ...changed, cursor });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual(INVALID_CURSOR);
      }
    });

    it('one and the same invalid_cursor for a changed and for an expired cursor', async () => {
      await insertMany(1);
      const { nextCursor } = await pageOf({ limit: '1' });
      const [payload, signature] = String(nextCursor).split('.');
      const flipped = (signature.startsWith('0') ? '1' : '0') + signature.slice(1);
      const expired = app.get(UserListCursorCodec).encode(
        { ...DEFAULT_QUERY, limit: 1 },
        {
          snapshotAt: '2026-12-22T10:00:00.000000Z',
          issuedAt: new Date(Date.now() - 15 * 60_000),
          after: { createdAt: '2026-12-22T09:00:00.000000Z', id: actor.id },
        },
      );

      for (const cursor of ['x', `${payload}.${flipped}`, expired]) {
        const res = await list({ limit: '1', cursor });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual(INVALID_CURSOR);
      }
    });
  });

  it('a cursor signed before a key rotation still works; the next one has the active key', async () => {
    await insertMany(3);
    const kidOf = (cursor: unknown) =>
      (
        JSON.parse(Buffer.from(String(cursor).split('.')[0], 'base64url').toString()) as Page & {
          kid: string;
        }
      ).kid;
    const settings = app.get(UserListSettings);
    const beforeRotation = new UserListCursorCodec({ ...settings, activeKid: 'old' });
    const first = await pageOf({ limit: '1' });
    const query = { ...DEFAULT_QUERY, limit: 1 };
    const state = app.get(UserListCursorCodec).decode(String(first.nextCursor), query, new Date());
    const cursor = beforeRotation.encode(query, state);

    const second = await pageOf({ limit: '1', cursor });
    expect(kidOf(cursor)).toBe('old');
    expect(emails(second)).toEqual(['t2@example.com']);
    expect(kidOf(second.nextCursor)).toBe('current');
  });

  it.each([
    ['the database is down', 'ECONNREFUSED'],
    ['the query took too long', '57014'],
  ])('503 without items when %s', async (_case, code) => {
    jest
      .spyOn(app.get(UserListRepository), 'findPage')
      .mockRejectedValue(
        new QueryFailedError('SELECT', [], Object.assign(new Error('failed'), { code })),
      );

    const res = await list();
    expect(res.statusCode).toBe(503);
    expect(res.json()).not.toHaveProperty('items');
  });

  describe('limits', () => {
    it('the 61st page in a minute is 429 for this user only, also with a bad cursor', async () => {
      const other = await signIn(app, 'other@example.com', [LISTER]);
      for (let i = 0; i < 60; i += 1) expect((await list()).statusCode).toBe(200);

      const res = await list({ cursor: 'bad' });
      expect(res.statusCode).toBe(429);
      expect(res.json()).toMatchObject({ statusCode: 429, code: 'too_many_user_lists' });
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect((await list({}, other)).statusCode).toBe(200);
    });

    it('a request refused with 400 or 403 does not use up the limit of the user', async () => {
      const hit = jest.spyOn(app.get(UserListLimiter), 'hit');
      await list({ limit: '0' });
      await unassignRole(app, actor.id, LISTER);
      await list();
      expect(hit).not.toHaveBeenCalled();
    });

    it('the 121st request from one IP is 429 even without a session', async () => {
      const from = (remoteAddress: string) =>
        app.inject({ method: 'GET', url: '/admin/users', remoteAddress });
      for (let i = 0; i < 120; i += 1) expect((await from('10.0.0.1')).statusCode).toBe(401);

      const res = await from('10.0.0.1');
      expect(res.statusCode).toBe(429);
      expect(Number(res.headers['retry-after-userlist'])).toBeGreaterThan(0);
      expect((await from('10.0.0.2')).statusCode).toBe(401);
    });

    it('503 when the limiter loses Redis: users are not read', async () => {
      jest
        .spyOn(app.get(FixedWindowLimiter), 'hit')
        .mockRejectedValue(new RedisUnavailableException());
      const findPage = jest.spyOn(app.get(UserListRepository), 'findPage');

      const res = await list();
      expect(res.statusCode).toBe(503);
      expect(res.json()).not.toHaveProperty('items');
      expect(findPage).not.toHaveBeenCalled();
    });
  });

  it('logs every outcome without the search, the cursor or anything of the listed users', async () => {
    for (const n of [1, 2]) {
      await insertTarget(app, `target-secret${n}@example.com`, {
        displayName: 'Secret Name',
        photoKey: `secret-key${n}.webp`,
      });
    }
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );
    const events = () =>
      spies.flatMap((spy) =>
        (spy.mock.calls as [Record<string, unknown>][]).map(([event]) => event),
      );
    const params = { limit: '1', searchBy: 'email', q: 'target-secret', status: 'active' };

    const { nextCursor } = await pageOf(params);
    await list({ ...params, order: 'asc', cursor: String(nextCursor) });
    await list({ 'param-secret@example.com': 'target-secret' });
    await list({ searchBy: 'displayName', q: 'target-secret\n' + 'x'.repeat(90) });
    const failure = jest
      .spyOn(app.get(UserListRepository), 'findPage')
      .mockRejectedValue(
        new QueryFailedError(
          'SELECT',
          ['target-secret'],
          Object.assign(new Error('target-secret'), { code: '57014' }),
        ),
      );
    await list(params);
    failure.mockRestore();
    const hit = jest.spyOn(app.get(FixedWindowLimiter), 'hit');
    hit.mockRejectedValueOnce(new RedisUnavailableException());
    await list(params);
    hit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 5 });
    await list(params);
    await unassignRole(app, actor.id, LISTER);
    await list({ ...params, cursor: String(nextCursor) });
    await setStatus(app, actor.id, 'blocked');
    await list({ ...params, cursor: String(nextCursor) });

    const request = {
      actorUserId: actor.id,
      operation: 'UserListController.list',
      limit: 1,
      sort: 'createdAt',
      searchBy: 'email',
      hasStatus: true,
    };
    expect(events()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'users_listed',
          ...request,
          order: 'desc',
          itemCount: 1,
          hasNext: true,
          durationMs: expect.any(Number) as number,
        }),
        expect.objectContaining({
          event: 'users_list_invalid_cursor',
          problem: 'query_mismatch',
          ...request,
          order: 'asc',
        }),
        expect.objectContaining({ event: 'users_list_unavailable', category: 'timeout' }),
        expect.objectContaining({ event: 'users_list_rate_limited' }),
      ]),
    );
    const statuses = events().map((event) => event.status);
    expect(statuses).toEqual(expect.arrayContaining([200, 400, 401, 403, 429, 503]));
    const logged = JSON.stringify(events());
    const [payload, signature] = String(nextCursor).split('.');
    for (const secret of [
      'target-secret',
      'param-secret',
      'Secret Name',
      'secret-key',
      '/photo',
      'lister@example.com',
      '/admin/users?',
      payload,
      signature,
    ]) {
      expect(logged).not.toContain(secret);
    }
  });
});
