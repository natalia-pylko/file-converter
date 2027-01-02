import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { QueryFailedError } from 'typeorm';

import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import { UserReadLimiter } from '@/modules/users/view/user-read.limiter';
import { UsersService } from '@/modules/users/users.service';

import { unassignRole } from '../../rbac/rbac-test-kit';
import {
  Actor,
  getAs,
  insertTarget,
  PERMISSION_DENIED,
  PROFILE_KEYS,
  PUBLIC_BASE_URL,
  READER,
  READER_ANY,
  resetWorld,
  setStatus,
  signIn,
  startViewApp,
  unknownId,
  USER_NOT_FOUND,
  ViewApp,
} from '../users-kit';

// Real session, real RBAC snapshot (reset per test): only the order of the checks decides the status.
describe('GET /users/:userId (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;

  const startWith = async (options: Parameters<typeof startViewApp>[0] = {}) => {
    world = await startViewApp(options);
    app = world.app;
    await resetWorld(app);
  };

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  describe('what comes back', () => {
    beforeEach(() => startWith());

    it('200: own profile, exactly the seven fields, email unmasked, nothing internal', async () => {
      const actor = await signIn(app, 'own@example.com', [READER]);

      const res = await getAs(app, `/users/${actor.id}`, actor);

      expect(res.statusCode).toBe(200);
      const body = res.json<Record<string, unknown>>();
      expect(Object.keys(body).sort()).toEqual(PROFILE_KEYS);
      expect(body).toMatchObject({
        id: actor.id,
        email: 'own@example.com',
        displayName: null,
        photoUrl: null,
        status: 'active',
      });
      expect(res.body).not.toMatch(/password|hash|photoKey|photo_key|argon/i);
      expect(new Date(body.createdAt as string).toISOString()).toBe(body.createdAt);
    });

    it('200: someone else’s profile with users@read_any: the same seven fields, photoUrl by route', async () => {
      const actor = await signIn(app, 'admin@example.com', [READER_ANY]);
      const targetId = await insertTarget(app, 'target@example.com', {
        displayName: 'Ana Pérez',
        photoKey: 'secret-key.webp',
      });

      const res = await getAs(app, `/users/${targetId}`, actor);

      expect(res.statusCode).toBe(200);
      expect(Object.keys(res.json<object>()).sort()).toEqual(PROFILE_KEYS);
      expect(res.json()).toMatchObject({
        id: targetId,
        email: 'target@example.com',
        displayName: 'Ana Pérez',
        photoUrl: expect.stringMatching(
          new RegExp(`^${PUBLIC_BASE_URL}/users/${targetId}/photo\\?v=\\d+$`),
        ) as unknown,
      });
      expect(res.body).not.toContain('secret-key');
    });

    it.each(['pending', 'active', 'blocked', 'deleting', 'deleted'])(
      'a target in status %s is visible to the one with the rights; deleting and deleted have no photoUrl',
      async (status) => {
        const actor = await signIn(app, 'admin@example.com', [READER_ANY]);
        const targetId = await insertTarget(app, 't@example.com', { status, photoKey: 'k.webp' });

        const res = await getAs(app, `/users/${targetId}`, actor);

        expect(res.statusCode).toBe(200);
        expect(res.json<{ status: string }>().status).toBe(status);
        expect(res.json<{ photoUrl: string | null }>().photoUrl === null).toBe(
          status === 'deleting' || status === 'deleted',
        );
      },
    );
  });

  describe('order of the checks: access first, lookup last', () => {
    let actor: Actor;
    let reader: Actor;
    let existing: string;

    beforeEach(async () => {
      await startWith();
      existing = await insertTarget(app, 'target@example.com');
      actor = await signIn(app, 'norole@example.com');
      reader = await signIn(app, 'reader@example.com', [READER]);
    });

    it('401 without a session, before anything else (also for a malformed id)', async () => {
      expect((await getAs(app, `/users/${existing}`)).statusCode).toBe(401);
      expect((await getAs(app, '/users/bad.id')).statusCode).toBe(401);
    });

    it('403 without users@read: for yourself, someone else, and a missing id alike', async () => {
      for (const id of [actor.id, existing, unknownId(), 'not-a-uuid']) {
        const res = await getAs(app, `/users/${id}`, actor);
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual(PERMISSION_DENIED);
      }
    });

    it('403 without users@read_any for someone else: existing and missing ids give one answer', async () => {
      const existingRes = await getAs(app, `/users/${existing}`, reader);
      const missingRes = await getAs(app, `/users/${unknownId()}`, reader);
      const nonUuidRes = await getAs(app, '/users/not-a-uuid', reader);

      for (const res of [existingRes, missingRes, nonUuidRes]) {
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual(PERMISSION_DENIED);
      }
    });

    it('404 only for the one who may look: a missing id, and an id that is no UUID', async () => {
      const any = await signIn(app, 'any@example.com', [READER_ANY]);

      for (const id of [unknownId(), 'not-a-uuid', 'user_01-X']) {
        const res = await getAs(app, `/users/${id}`, any);
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual(USER_NOT_FOUND);
      }
    });

    it('200: the own id in upper case is still yourself, no read_any needed', async () => {
      const res = await getAs(app, `/users/${reader.id.toUpperCase()}`, reader);

      expect(res.statusCode).toBe(200);
      expect(res.json<{ id: string }>().id).toBe(reader.id);
    });

    it('400 for a malformed id, but only for the one who passed the access checks', async () => {
      const any = await signIn(app, 'any@example.com', [READER_ANY]);

      for (const id of ['a.b', 'x'.repeat(129), 'a%20b', 'ключ']) {
        const res = await getAs(app, `/users/${encodeURI(id)}`, any);
        expect(res.statusCode).toBe(400);
      }
      expect((await getAs(app, '/users/a.b', actor)).statusCode).toBe(403);
    });

    it('a well-formed id of the maximum length (128) is just an unknown user: 404, not a router error', async () => {
      const any = await signIn(app, 'any@example.com', [READER_ANY]);

      const res = await getAs(app, `/users/${'x'.repeat(128)}`, any);

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(USER_NOT_FOUND);
    });
  });

  describe('who may call at all', () => {
    beforeEach(() => startWith());

    it.each(['pending', 'blocked', 'deleting', 'deleted'])(
      '401 invalid_session when the actor is %s now (the token was issued while active)',
      async (status) => {
        const actor = await signIn(app, 'was-active@example.com', [READER]);
        expect((await getAs(app, `/users/${actor.id}`, actor)).statusCode).toBe(200);

        await setStatus(app, actor.id, status);
        const res = await getAs(app, `/users/${actor.id}`, actor);

        expect(res.statusCode).toBe(401);
        expect(res.json()).toMatchObject({ code: 'invalid_session' });
      },
    );

    it('rights come from the current snapshot, not from the token: removing the role closes the route', async () => {
      const actor = await signIn(app, 'reader@example.com', [READER]);
      expect((await getAs(app, `/users/${actor.id}`, actor)).statusCode).toBe(200);

      await unassignRole(app, actor.id, READER);

      const res = await getAs(app, `/users/${actor.id}`, actor);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
    });
  });

  describe('limits per user', () => {
    beforeEach(() => startWith({ ownLimit: 2, foreignLimit: 1 }));

    it('own reads: the third in the window is 429 with Retry-After', async () => {
      const actor = await signIn(app, 'own@example.com', [READER]);

      expect((await getAs(app, `/users/${actor.id}`, actor)).statusCode).toBe(200);
      expect((await getAs(app, `/users/${actor.id}`, actor)).statusCode).toBe(200);
      const res = await getAs(app, `/users/${actor.id}`, actor);

      expect(res.statusCode).toBe(429);
      expect(res.json()).toMatchObject({ statusCode: 429, code: 'too_many_user_reads' });
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('foreign reads have their own, lower limit, counted apart from own reads', async () => {
      const actor = await signIn(app, 'any@example.com', [READER_ANY]);
      const targetId = await insertTarget(app, 'target@example.com');

      expect((await getAs(app, `/users/${targetId}`, actor)).statusCode).toBe(200);
      expect((await getAs(app, `/users/${targetId}`, actor)).statusCode).toBe(429);
      // Own reads still have their two.
      expect((await getAs(app, `/users/${actor.id}`, actor)).statusCode).toBe(200);
    });

    it('one user hitting the limit does not block another', async () => {
      const first = await signIn(app, 'first@example.com', [READER]);
      const second = await signIn(app, 'second@example.com', [READER]);
      for (let i = 0; i < 3; i++) {
        await getAs(app, `/users/${first.id}`, first);
      }

      expect((await getAs(app, `/users/${first.id}`, first)).statusCode).toBe(429);
      expect((await getAs(app, `/users/${second.id}`, second)).statusCode).toBe(200);
    });

    it('a refused read_any does not use up the foreign limit', async () => {
      const reader = await signIn(app, 'reader@example.com', [READER]);
      const targetId = await insertTarget(app, 'target@example.com');
      for (let i = 0; i < 3; i++) {
        expect((await getAs(app, `/users/${targetId}`, reader)).statusCode).toBe(403);
      }
    });
  });

  describe('outages answer 503, never 401', () => {
    it('the read limiter loses Redis: 503, and the lookup is not reached', async () => {
      await startWith({
        overrides: [
          {
            provide: UserReadLimiter,
            useValue: { hit: () => Promise.reject(new RedisUnavailableException()) },
          },
        ],
      });
      const actor = await signIn(app, 'own@example.com', [READER]);
      const lookup = jest.spyOn(app.get(UsersService), 'findProfileById');

      const res = await getAs(app, `/users/${actor.id}`, actor);

      expect(res.statusCode).toBe(503);
      expect(res.json<{ statusCode: number }>().statusCode).toBe(503);
      expect(lookup).not.toHaveBeenCalled();
    });

    it('the profile lookup loses the database: 503', async () => {
      await startWith();
      const actor = await signIn(app, 'own@example.com', [READER]);
      jest
        .spyOn(app.get(UsersService), 'findProfileById')
        .mockRejectedValue(
          new QueryFailedError(
            'SELECT',
            [],
            Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
          ),
        );

      const res = await getAs(app, `/users/${actor.id}`, actor);

      expect(res.statusCode).toBe(503);
    });
  });

  describe('logs carry no personal data', () => {
    beforeEach(() => startWith());

    it('an own read, a foreign read, a refusal, a 404 and a 429 log ids only', async () => {
      (world.settings as { readForeignLimit: number }).readForeignLimit = 1;
      const any = await signIn(app, 'actor-secret@example.com', [READER_ANY]);
      const targetId = await insertTarget(app, 'target-secret@example.com', {
        displayName: 'Secret Name',
        photoKey: 'secret-key.webp',
      });
      const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation(),
      );

      await getAs(app, `/users/${any.id}`, any); // own
      await getAs(app, `/users/${targetId}`, any); // foreign, allowed
      await getAs(app, `/users/${targetId}`, any); // foreign, 429
      await getAs(app, `/users/${unknownId()}`, any); // 429 again (limit 1): never reaches the lookup
      (world.settings as { readForeignLimit: number }).readForeignLimit = 60;
      await getAs(app, `/users/${unknownId()}`, any); // 404 after the lookup

      const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls as unknown[]));
      expect(logged).toContain('users_foreign_read');
      expect(logged).toContain('users_read_rate_limited');
      expect(logged).toContain('users_read_not_found');
      for (const secret of ['target-secret', 'actor-secret', 'Secret Name', 'secret-key']) {
        expect(logged).not.toContain(secret);
      }
    });
  });
});
