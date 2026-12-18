import { rm } from 'node:fs/promises';

import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import { PhotoStorage } from '@/modules/users/common/photo-storage';
import { UserReadLimiter } from '@/modules/users/view/user-read.limiter';

import { WEBP_BYTES } from '../../../support/photo-fixtures';
import {
  Actor,
  getAs,
  insertTarget,
  PERMISSION_DENIED,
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

describe('GET /users/:userId/photo (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let storageRead: jest.SpyInstance;

  beforeEach(async () => {
    world = await startViewApp();
    app = world.app;
    await resetWorld(app);
    storageRead = jest.spyOn(app.get(PhotoStorage, { strict: false }), 'read');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
    await world.photos.cleanup();
  });

  const withPhoto = async (email: string, key = 'abc123.webp', status = 'active') => {
    await world.photos.write(key, WEBP_BYTES);
    return insertTarget(app, email, { photoKey: key, status });
  };

  it.each([
    ['yourself, with users@read', READER, true],
    ['someone else, with users@read_any', READER_ANY, false],
  ])('200: the stored bytes with the image headers for %s', async (_label, role, own) => {
    const actor = await signIn(app, 'actor@example.com', [role]);
    const targetId = own ? actor.id : await insertTarget(app, 'target@example.com');
    await world.photos.write('abc123.webp', WEBP_BYTES);
    await app
      .get(DataSource)
      .query('UPDATE users SET photo_key = $2 WHERE id = $1', [targetId, 'abc123.webp']);

    const res = await getAs(app, `/users/${targetId}/photo`, actor);

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('private, max-age=300');
    expect(res.rawPayload.equals(WEBP_BYTES)).toBe(true);
  });

  it('the photoUrl of a profile leads here: the same rights apply to it', async () => {
    const any = await signIn(app, 'any@example.com', [READER_ANY]);
    const reader = await signIn(app, 'reader@example.com', [READER]);
    const targetId = await withPhoto('target@example.com');
    const profile = await getAs(app, `/users/${targetId}`, any);
    const url = profile.json<{ photoUrl: string }>().photoUrl;
    expect(url).toMatch(new RegExp(`^${PUBLIC_BASE_URL}/users/${targetId}/photo\\?v=\\d+$`));
    const path = url.slice(PUBLIC_BASE_URL.length);

    expect((await getAs(app, path, any)).statusCode).toBe(200);
    expect((await getAs(app, path, reader)).statusCode).toBe(403);
    expect((await getAs(app, path)).statusCode).toBe(401);
  });

  describe('403 and 404 come before the storage is touched', () => {
    let reader: Actor;
    let any: Actor;

    beforeEach(async () => {
      reader = await signIn(app, 'reader@example.com', [READER]);
      any = await signIn(app, 'any@example.com', [READER_ANY]);
    });

    it('403 for someone else’s photo without read_any, whether it exists or not', async () => {
      const targetId = await withPhoto('target@example.com');

      for (const id of [targetId, unknownId()]) {
        const res = await getAs(app, `/users/${id}/photo`, reader);
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual(PERMISSION_DENIED);
      }
      expect(storageRead).not.toHaveBeenCalled();
    });

    it.each([
      ['no such user', () => unknownId()],
      ['a non-UUID id', () => 'user_01-X'],
      ['no photo yet', () => insertTarget(app, 'nophoto@example.com')],
      ['the account is deleting', () => withPhoto('del1@example.com', 'k1.webp', 'deleting')],
      ['the account is deleted', () => withPhoto('del2@example.com', 'k2.webp', 'deleted')],
    ])('404 (and no storage read): %s', async (_label, makeId) => {
      const id = await makeId();

      const res = await getAs(app, `/users/${id}/photo`, any);

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(USER_NOT_FOUND);
      expect(res.headers['cache-control']).not.toBe('private, max-age=300');
      expect(String(res.headers['content-type'])).toContain('application/json');
      expect(storageRead).not.toHaveBeenCalled();
    });
  });

  describe('a stored key whose object cannot be read is 503, not "no photo"', () => {
    it('the file is missing', async () => {
      const any = await signIn(app, 'any@example.com', [READER_ANY]);
      const targetId = await insertTarget(app, 'target@example.com', { photoKey: 'gone.webp' });

      const res = await getAs(app, `/users/${targetId}/photo`, any);

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ statusCode: 503, code: 'photo_unavailable' });
      expect(res.body).not.toContain('gone.webp');
      expect(res.body).not.toContain(world.photos.dir);
    });

    it('the photo folder is gone', async () => {
      const any = await signIn(app, 'any@example.com', [READER_ANY]);
      const targetId = await withPhoto('target@example.com');
      await rm(world.photos.dir, { recursive: true, force: true });

      const res = await getAs(app, `/users/${targetId}/photo`, any);

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: 'photo_unavailable' });
    });
  });

  describe('limits, outages and who may call', () => {
    it('429 on the photo route too, and the storage is not read for the refused request', async () => {
      (world.settings as { readOwnLimit: number }).readOwnLimit = 1;
      const owner = await signIn(app, 'owner@example.com', [READER]);
      await world.photos.write('own.webp', WEBP_BYTES);
      await app
        .get(DataSource)
        .query('UPDATE users SET photo_key = $2 WHERE id = $1', [owner.id, 'own.webp']);

      expect((await getAs(app, `/users/${owner.id}/photo`, owner)).statusCode).toBe(200);
      storageRead.mockClear();
      const res = await getAs(app, `/users/${owner.id}/photo`, owner);

      expect(res.statusCode).toBe(429);
      expect(res.json()).toMatchObject({ code: 'too_many_user_reads' });
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(storageRead).not.toHaveBeenCalled();
    });

    it('the limiter loses Redis: 503 and the storage is not read', async () => {
      const owner = await signIn(app, 'owner@example.com', [READER]);
      jest
        .spyOn(app.get(UserReadLimiter, { strict: false }), 'hit')
        .mockRejectedValue(new RedisUnavailableException());

      const res = await getAs(app, `/users/${owner.id}/photo`, owner);

      expect(res.statusCode).toBe(503);
      expect(storageRead).not.toHaveBeenCalled();
    });

    it.each(['pending', 'blocked', 'deleting', 'deleted'])(
      '401 when the actor is %s now, and the storage is not read',
      async (status) => {
        const owner = await signIn(app, 'owner@example.com', [READER]);
        await setStatus(app, owner.id, status);

        const res = await getAs(app, `/users/${owner.id}/photo`, owner);

        expect(res.statusCode).toBe(401);
        expect(storageRead).not.toHaveBeenCalled();
      },
    );

    it('400 for a malformed id, but 401/403 first for the one without a session or users@read', async () => {
      const any = await signIn(app, 'any@example.com', [READER_ANY]);
      const noRole = await signIn(app, 'norole@example.com');

      expect((await getAs(app, '/users/a.b/photo', any)).statusCode).toBe(400);
      expect((await getAs(app, '/users/a.b/photo', noRole)).statusCode).toBe(403);
      expect((await getAs(app, '/users/a.b/photo')).statusCode).toBe(401);
      expect(storageRead).not.toHaveBeenCalled();
    });

    it('error answers carry no image headers: no nosniff, no Cache-Control', async () => {
      const any = await signIn(app, 'any@example.com', [READER_ANY]);
      const missingFile = await insertTarget(app, 'target@example.com', { photoKey: 'gone.webp' });

      for (const id of [unknownId(), missingFile]) {
        const res = await getAs(app, `/users/${id}/photo`, any);
        expect([404, 503]).toContain(res.statusCode);
        expect(res.headers['x-content-type-options']).toBeUndefined();
        expect(res.headers['cache-control']).toBeUndefined();
      }
    });
  });
});
