import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource, QueryFailedError } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';
import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import { UserUpdateLimiter } from '@/modules/users/update/user-update.limiter';
import { UsersService } from '@/modules/users/users.service';

import { tokenOf } from '../../../support/auth-cookies';
import { assignRole, grant } from '../../rbac/rbac-test-kit';
import {
  Actor,
  insertTarget,
  PASSWORD,
  PERMISSION_DENIED,
  PROFILE_KEYS,
  resetWorld,
  signIn,
  startViewApp,
  unknownId,
  USER_NOT_FOUND,
  ViewApp,
} from '../users-kit';

/** `users@update` only, and the admin set: `update` + `update_any`. */
const EDITOR = 'scn-editor';
const ADMIN = 'scn-user-admin';
/** Holds `rbac@manage`: the role the last-admin rule protects. */
const RBAC_ADMIN = 'scn-rbac-admin';

// Real session, real RBAC, real transactions: the order of the checks and the locks decide the answer.
describe('PATCH /users/:userId (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;

  const startWith = async (options: Parameters<typeof startViewApp>[0] = {}) => {
    world = await startViewApp(options);
    app = world.app;
    await resetWorld(app);
    await grant(app, EDITOR, 'users', ['read', 'update']);
    await grant(app, ADMIN, 'users', ['read', 'update', 'update_any']);
    await grant(app, RBAC_ADMIN, 'rbac', ['manage']);
  };

  const patch = (
    id: string,
    payload: unknown,
    actor?: Actor,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'PATCH',
      url: `/users/${id}`,
      cookies: actor?.cookies,
      headers: { 'content-type': 'application/json', ...headers },
      payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
    });

  const rowOf = async (id: string) => {
    const [row] = await app
      .get(DataSource)
      .query<
        { email: string; display_name: string | null; status: string; updated_at: Date }[]
      >('SELECT email, display_name, status, updated_at FROM users WHERE id = $1', [id]);
    return row;
  };

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  describe('Self', () => {
    beforeEach(() => startWith());

    it('changes the display name: 200, the seven fields, updatedAt moves', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      const before = await rowOf(self.id);

      const res = await patch(self.id, { displayName: '  Ada  Lovelace ' }, self);

      expect(res.statusCode).toBe(200);
      expect(Object.keys(res.json<object>()).sort()).toEqual(PROFILE_KEYS);
      expect(res.json()).toMatchObject({ id: self.id, displayName: 'Ada  Lovelace' });
      const after = await rowOf(self.id);
      expect(after.display_name).toBe('Ada  Lovelace');
      expect(after.updated_at.getTime()).toBeGreaterThan(before.updated_at.getTime());
    });

    it('null clears the name; the same value again is a no-op that keeps updatedAt', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      await patch(self.id, { displayName: 'Ada' }, self);
      const named = await rowOf(self.id);

      const same = await patch(self.id, { displayName: 'Ada' }, self);
      expect(same.statusCode).toBe(200);
      expect((await rowOf(self.id)).updated_at).toEqual(named.updated_at);

      const cleared = await patch(self.id, { displayName: null }, self);
      expect(cleared.json()).toMatchObject({ displayName: null });
    });

    it.each([
      ['email', { email: 'new@example.com' }],
      ['status', { status: 'blocked' }],
    ])('sends %s for their own profile: 403, the row is unchanged', async (_field, body) => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);

      const res = await patch(self.id, body, self);

      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
      expect(await rowOf(self.id)).toMatchObject({ email: 'self@example.com', status: 'active' });
    });
  });

  describe('order of the checks', () => {
    beforeEach(() => startWith());

    it('no session: 401', async () => {
      const res = await patch(unknownId(), { displayName: 'X' });

      expect(res.statusCode).toBe(401);
    });

    it('no users@update: 403 even for the own profile', async () => {
      const self = await signIn(app, 'self@example.com');

      const res = await patch(self.id, { displayName: 'X' }, self);

      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
    });

    it('someone else without update_any: the same 403 for an existing and a made-up id', async () => {
      const editor = await signIn(app, 'editor@example.com', [EDITOR]);
      const targetId = await insertTarget(app, 'target@example.com');
      const lookup = jest.spyOn(app.get(UsersService), 'findProfileByIdWithLock');

      const existing = await patch(targetId, { displayName: 'X' }, editor);
      const missing = await patch(unknownId(), { displayName: 'X' }, editor);

      expect(existing.json()).toEqual(PERMISSION_DENIED);
      expect(missing.json()).toEqual(PERMISSION_DENIED);
      expect(lookup).not.toHaveBeenCalled();
      expect((await rowOf(targetId)).display_name).toBeNull();
    });

    it('with update_any and a made-up id: 404', async () => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN]);

      const res = await patch(unknownId(), { displayName: 'X' }, admin);

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(USER_NOT_FOUND);
    });

    it('a cross-origin request without X-CSRF-Protection: 403 csrf_rejected, nothing written', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      const [trusted] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));

      const res = await patch(self.id, { displayName: 'X' }, self, {
        host: 'api.local',
        origin: trusted,
      });

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'csrf_rejected' });
      expect((await rowOf(self.id)).display_name).toBeNull();
    });
  });

  describe('the body', () => {
    beforeEach(() => startWith());

    it.each([
      ['empty', {}],
      ['an unknown field', { displayName: 'X', nickname: 'x' }],
      ['a typo of a field', { displayname: 'X' }],
      ['id', { id: unknownId() }],
      ['password', { password: 'Secret123' }],
      ['photoUrl', { photoUrl: 'https://x' }],
      ['an empty name', { displayName: '   ' }],
      ['email: null', { email: null }],
      ['status: null', { status: null }],
      ['status deleted', { status: 'deleted' }],
      ['a repeated key', '{"displayName":"A","displayName":"B"}'],
    ])('%s: 400 and the row is unchanged', async (_case, body) => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN]);

      const res = await patch(admin.id, body, admin);

      expect(res.statusCode).toBe(400);
      expect(await rowOf(admin.id)).toMatchObject({ display_name: null, status: 'active' });
    });
  });

  describe('Admin', () => {
    beforeEach(() => startWith());

    it('changes name, email and status of someone else in one request', async () => {
      // An RBAC admin must exist, or blocking anyone would leave none (409, see "blocking").
      const admin = await signIn(app, 'admin@example.com', [ADMIN, RBAC_ADMIN]);
      const targetId = await insertTarget(app, 'target@example.com');

      const res = await patch(
        targetId,
        { displayName: 'Grace', email: '  Grace+Work@Example.COM ', status: 'blocked' },
        admin,
      );

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        displayName: 'Grace',
        email: 'grace+work@example.com',
        status: 'blocked',
      });
    });

    it('the current email again: 200 no-op', async () => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN]);
      const targetId = await insertTarget(app, 'target@example.com');
      const before = await rowOf(targetId);

      const res = await patch(targetId, { email: 'TARGET@example.com' }, admin);

      expect(res.statusCode).toBe(200);
      expect((await rowOf(targetId)).updated_at).toEqual(before.updated_at);
    });

    it('an email of another user: 409, nothing written', async () => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN]);
      const targetId = await insertTarget(app, 'target@example.com');

      const res = await patch(targetId, { email: 'admin@example.com', displayName: 'X' }, admin);

      expect(res.statusCode).toBe(409);
      expect(await rowOf(targetId)).toMatchObject({
        email: 'target@example.com',
        display_name: null,
      });
    });

    it.each(['pending', 'deleting', 'deleted'])(
      'a %s target: 409 user_not_editable',
      async (status) => {
        const admin = await signIn(app, 'admin@example.com', [ADMIN]);
        const targetId = await insertTarget(app, 'target@example.com', { status });

        const res = await patch(targetId, { displayName: 'X' }, admin);

        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: 'user_not_editable' });
        expect((await rowOf(targetId)).status).toBe(status);
      },
    );
  });

  describe('blocking', () => {
    beforeEach(() => startWith());

    it('ends the sessions: access and refresh give 401, the open login code is consumed', async () => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN, RBAC_ADMIN]);
      const credentials = { email: 'target@example.com', password: PASSWORD };
      await app.inject({ method: 'POST', url: '/auth/register', payload: credentials });
      const login = await app.inject({ method: 'POST', url: '/auth/login', payload: credentials });
      const [{ id: targetId }] = await app
        .get(DataSource)
        .query<{ id: string }[]>('SELECT id FROM users WHERE email = $1', [credentials.email]);
      await assignRole(app, targetId, EDITOR);
      await app.get(DataSource).query(
        `INSERT INTO login_challenges (user_id, method, secret_hash, last_sent_at)
         VALUES ($1, 'otp', 'not-a-hash', now())`,
        [targetId],
      );
      const target = { cookies: { access_token: tokenOf(login, 'access_token') } };

      const res = await patch(targetId, { status: 'blocked' }, admin);

      expect(res.statusCode).toBe(200);
      const own = await app.inject({
        method: 'GET',
        url: `/users/${targetId}`,
        cookies: target.cookies,
      });
      expect(own.statusCode).toBe(401);
      const refresh = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        cookies: { refresh_token: tokenOf(login, 'refresh_token') },
      });
      expect(refresh.statusCode).toBe(401);
      const [challenge] = await app
        .get(DataSource)
        .query<
          { consumed_reason: string | null }[]
        >('SELECT consumed_reason FROM login_challenges WHERE user_id = $1', [targetId]);
      expect(challenge.consumed_reason).toBe('user_inactive');
    });

    it('unblocking lets the user act again', async () => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN, RBAC_ADMIN]);
      const target = await signIn(app, 'target@example.com', [EDITOR]);
      expect((await patch(target.id, { status: 'blocked' }, admin)).statusCode).toBe(200);
      expect((await patch(target.id, { displayName: 'X' }, target)).statusCode).toBe(401);

      const res = await patch(target.id, { status: 'active' }, admin);

      expect(res.statusCode).toBe(200);
      const own = await patch(target.id, { displayName: 'Back' }, target);
      expect(own.statusCode).toBe(200);
    });

    it('no active RBAC admin would be left: blocking any user is refused (course: "another active user with rbac@manage remains")', async () => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN]);
      const targetId = await insertTarget(app, 'target@example.com');

      const res = await patch(targetId, { status: 'blocked' }, admin);

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'rbac_last_manager' });
    });

    it('the only active RBAC admin cannot be blocked: 409 rbac_last_manager, status kept', async () => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN, RBAC_ADMIN]);

      const res = await patch(admin.id, { status: 'blocked' }, admin);

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'rbac_last_manager' });
      expect((await rowOf(admin.id)).status).toBe('active');
    });

    it('another active RBAC admin remains: blocking an admin is allowed', async () => {
      const first = await signIn(app, 'first@example.com', [ADMIN, RBAC_ADMIN]);
      const second = await signIn(app, 'second@example.com', [ADMIN, RBAC_ADMIN]);

      const res = await patch(second.id, { status: 'blocked' }, first);

      expect(res.statusCode).toBe(200);
    });
  });

  describe('races', () => {
    beforeEach(() => startWith());

    it('two admins block each other at once: one wins, one active RBAC admin is left', async () => {
      const first = await signIn(app, 'first@example.com', [ADMIN, RBAC_ADMIN]);
      const second = await signIn(app, 'second@example.com', [ADMIN, RBAC_ADMIN]);

      const answers = await Promise.all([
        patch(second.id, { status: 'blocked' }, first),
        patch(first.id, { status: 'blocked' }, second),
      ]);

      // The loser either waited on the policy lock (409) or was already blocked at the guard (401).
      const statuses = answers.map((r) => r.statusCode).sort();
      expect(statuses[0]).toBe(200);
      expect([401, 409]).toContain(statuses[1]);
      const active = await app
        .get(DataSource)
        .query<
          { count: number }[]
        >(`SELECT count(*)::int AS count FROM users WHERE id = ANY($1) AND status = 'active'`, [[first.id, second.id]]);
      expect(active[0].count).toBe(1);
    });

    it('two targets get the same email at once: one 200, one 409, never a 500', async () => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN]);
      const a = await insertTarget(app, 'a@example.com');
      const b = await insertTarget(app, 'b@example.com');

      const answers = await Promise.all([
        patch(a, { email: 'same@example.com' }, admin),
        patch(b, { email: 'same@example.com' }, admin),
      ]);

      expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const owners = await app
        .get(DataSource)
        .query<
          { count: number }[]
        >(`SELECT count(*)::int AS count FROM users WHERE email = 'same@example.com'`);
      expect(owners[0].count).toBe(1);
    });
  });

  describe('limits and outages', () => {
    it('over the per-user change limit: 429 with Retry-After, nothing written', async () => {
      await startWith({ updateLimit: 2 });
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      await patch(self.id, { displayName: 'One' }, self);
      await patch(self.id, { displayName: 'Two' }, self);

      const res = await patch(self.id, { displayName: 'Three' }, self);

      expect(res.statusCode).toBe(429);
      expect(res.json()).toMatchObject({ code: 'too_many_user_updates' });
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect((await rowOf(self.id)).display_name).toBe('Two');
    });

    it('the limiter loses Redis: 503, the row is not even read', async () => {
      await startWith({
        overrides: [
          {
            provide: UserUpdateLimiter,
            useValue: { hit: () => Promise.reject(new RedisUnavailableException()) },
          },
        ],
      });
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      const lookup = jest.spyOn(app.get(UsersService), 'findProfileByIdWithLock');

      const res = await patch(self.id, { displayName: 'X' }, self);

      expect(res.statusCode).toBe(503);
      expect(lookup).not.toHaveBeenCalled();
    });

    it('the update loses the database: 503, not 500', async () => {
      await startWith();
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      jest
        .spyOn(app.get(UsersService), 'findProfileByIdWithLock')
        .mockRejectedValue(
          new QueryFailedError(
            'SELECT',
            [],
            Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
          ),
        );

      const res = await patch(self.id, { displayName: 'X' }, self);

      expect(res.statusCode).toBe(503);
    });
  });

  describe('logs', () => {
    beforeEach(() => startWith());

    it('carry field names and ids, never the new or old values', async () => {
      const logged: unknown[] = [];
      for (const level of ['log', 'warn', 'error'] as const) {
        jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
          logged.push(args);
        });
      }
      const admin = await signIn(app, 'admin@example.com', [ADMIN]);
      const targetId = await insertTarget(app, 'old-secret@example.com');
      await insertTarget(app, 'taken-secret@example.com');

      await patch(targetId, { email: 'new-secret@example.com', displayName: 'Secret Name' }, admin);
      await patch(targetId, { email: 'taken-secret@example.com' }, admin);

      const text = JSON.stringify(logged);
      expect(text).toContain('users_updated');
      expect(text).toContain('email_taken');
      expect(text).toContain('displayName');
      expect(text).not.toMatch(/secret@example\.com|Secret Name/);
    });
  });
});
