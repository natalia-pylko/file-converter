import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import sharp from 'sharp';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';
import { PhotoStorage } from '@/modules/users/common/photo-storage';
import { PHOTO_STORAGE_MARKER } from '@/modules/users/common/photo-storage.constants';
import { PhotoStorageUnavailableError } from '@/modules/users/common/photo-storage.types';
import { UsersService } from '@/modules/users/users.service';
import type { ProfileRow } from '@/modules/users/users.types';

import { truncateTables } from '../../../support/db-utils';
import { grant } from '../../rbac/rbac-test-kit';
import {
  getAs,
  insertTarget,
  PERMISSION_DENIED,
  PROFILE_KEYS,
  PUBLIC_BASE_URL,
  resetWorld,
  signIn,
  startViewApp,
  unknownId,
  USER_NOT_FOUND,
  ViewApp,
} from '../users-kit';
import { cleanupJobs, filePart, jpeg, photoKeyOf, putPhoto } from './photo-kit';

const EDITOR = 'scn-editor';
const ADMIN = 'scn-user-admin';

describe('PUT /users/:userId/photo (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;

  const startWith = async (options: Parameters<typeof startViewApp>[0] = {}) => {
    world = await startViewApp(options);
    app = world.app;
    await resetWorld(app);
    await truncateTables(app, 'storage_cleanup_jobs');
    await grant(app, EDITOR, 'users', ['read', 'update']);
    await grant(app, ADMIN, 'users', ['read', 'update', 'update_any']);
  };

  const storedFiles = async () =>
    (await readdir(world.photos.dir)).filter((name) => name !== PHOTO_STORAGE_MARKER);

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  describe('Self', () => {
    beforeEach(() => startWith());

    it('stores a normalized WebP: 200 profile with photoUrl, the photo route serves it', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);

      const res = await putPhoto(app, self.id, [filePart(await jpeg(1600, 1200))], self);

      expect(res.statusCode).toBe(200);
      expect(Object.keys(res.json<object>()).sort()).toEqual(PROFILE_KEYS);
      const body = res.json<{ photoUrl: string; updatedAt: string }>();
      expect(body.photoUrl).toBe(
        `${PUBLIC_BASE_URL}/users/${self.id}/photo?v=${new Date(body.updatedAt).getTime()}`,
      );
      const key = await photoKeyOf(app, self.id);
      expect(key).toMatch(/^[0-9a-f]{32}$/);
      expect(res.body).not.toContain(key);
      expect(await storedFiles()).toEqual([key]);

      const photo = await getAs(app, `/users/${self.id}/photo`, self);
      expect(photo.statusCode).toBe(200);
      const meta = await sharp(photo.rawPayload).metadata();
      expect(meta).toMatchObject({ format: 'webp', width: 1024, height: 768 });
      expect(meta.exif).toBeUndefined();
      expect(photo.rawPayload.includes(Buffer.from('gps-secret-exif'))).toBe(false);
    });

    it('a replacement queues the old object for cleanup in the same change', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      await putPhoto(app, self.id, [filePart(await jpeg())], self);
      const first = await photoKeyOf(app, self.id);

      const firstUrl = (await getAs(app, `/users/${self.id}`, self)).json<{ photoUrl: string }>()
        .photoUrl;

      const res = await putPhoto(app, self.id, [filePart(await jpeg(800, 800))], self);

      expect(res.statusCode).toBe(200);
      // A new URL: a browser that cached the first photo fetches the second one.
      expect(res.json<{ photoUrl: string }>().photoUrl).not.toBe(firstUrl);
      const second = await photoKeyOf(app, self.id);
      expect(second).not.toBe(first);
      expect(await cleanupJobs(app)).toEqual([
        { object_key: first, reason: 'photo_replaced', status: 'queued' },
      ]);
      // The old object stays until the worker runs.
      expect((await storedFiles()).sort()).toEqual([first, second].sort());
    });

    it('two parallel uploads: both succeed, every replaced object is queued, none is lost', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      await putPhoto(app, self.id, [filePart(await jpeg())], self);
      const original = await photoKeyOf(app, self.id);

      const [a, b] = await Promise.all([
        putPhoto(app, self.id, [filePart(await jpeg(700, 700))], self),
        putPhoto(app, self.id, [filePart(await jpeg(900, 900))], self),
      ]);

      expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
      const current = await photoKeyOf(app, self.id);
      const queued = (await cleanupJobs(app)).map((job) => job.object_key);
      expect(queued).toHaveLength(2);
      expect(queued).toContain(original);
      expect(queued).not.toContain(current);
      // Every stored object is either the current photo or queued: no orphan.
      expect((await storedFiles()).sort()).toEqual([current, ...queued].sort());
    });
  });

  describe('access', () => {
    beforeEach(() => startWith());

    it('no users@update: 403, the file is not parsed or stored', async () => {
      const self = await signIn(app, 'self@example.com');

      const res = await putPhoto(app, self.id, [filePart(await jpeg())], self);

      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
      expect(await storedFiles()).toEqual([]);
    });

    it('someone else without update_any: the same 403 for an existing and a made-up id', async () => {
      const editor = await signIn(app, 'editor@example.com', [EDITOR]);
      const targetId = await insertTarget(app, 'target@example.com');

      for (const id of [targetId, unknownId()]) {
        const res = await putPhoto(app, id, [filePart(await jpeg())], editor);
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual(PERMISSION_DENIED);
      }
      expect(await photoKeyOf(app, targetId)).toBeNull();
      expect(await storedFiles()).toEqual([]);
    });

    it('admin: 200 for someone else, 404 for a made-up id with nothing stored', async () => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN]);
      const targetId = await insertTarget(app, 'target@example.com', { status: 'blocked' });

      expect((await putPhoto(app, targetId, [filePart(await jpeg())], admin)).statusCode).toBe(200);

      const missing = await putPhoto(app, unknownId(), [filePart(await jpeg())], admin);
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual(USER_NOT_FOUND);
      // The object written before the lookup was removed again.
      expect(await storedFiles()).toEqual([await photoKeyOf(app, targetId)]);
    });

    it.each(['pending', 'deleting', 'deleted'])(
      'target %s: 409, the profile and the folder stay as they were',
      async (status) => {
        const admin = await signIn(app, 'admin@example.com', [ADMIN]);
        const targetId = await insertTarget(app, 'target@example.com', { status });

        const res = await putPhoto(app, targetId, [filePart(await jpeg())], admin);

        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: 'user_not_editable' });
        expect(await photoKeyOf(app, targetId)).toBeNull();
        expect(await storedFiles()).toEqual([]);
      },
    );

    it('a cross-origin request without X-CSRF-Protection: 403 csrf_rejected', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      const [trusted] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));

      const res = await putPhoto(app, self.id, [filePart(await jpeg())], self, {
        host: 'api.local',
        origin: trusted,
      });

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'csrf_rejected' });
      expect(await storedFiles()).toEqual([]);
    });
  });

  describe('the file', () => {
    beforeEach(() => startWith());

    it.each([
      ['an SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', 415],
      ['a JPEG declared as PNG', null, 'image/png', 415],
      ['a cut JPEG', 'cut', 'image/jpeg', 400],
      ['a 32x32 JPEG', 'small', 'image/jpeg', 400],
    ] as const)('%s: %i, nothing stored', async (_case, kind, type, status) => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      const full = await jpeg(400, 300);
      const bytes = Buffer.isBuffer(kind)
        ? kind
        : kind === 'cut'
          ? full.subarray(0, 300)
          : kind === 'small'
            ? await jpeg(32, 32)
            : full;

      const res = await putPhoto(app, self.id, [filePart(bytes, type)], self);

      expect(res.statusCode).toBe(status);
      expect(await photoKeyOf(app, self.id)).toBeNull();
      expect(await storedFiles()).toEqual([]);
    });

    it('over 5 MiB: 413 photo_too_large', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);

      const res = await putPhoto(app, self.id, [filePart(Buffer.alloc(5 * 1024 * 1024 + 1))], self);

      expect(res.statusCode).toBe(413);
      expect(res.json()).toMatchObject({ code: 'photo_too_large' });
    });

    it('an extra field: 400 photo_invalid', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);

      const res = await putPhoto(
        app,
        self.id,
        [filePart(await jpeg()), { name: 'userId', value: 'other' }],
        self,
      );

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'photo_invalid' });
    });

    it('a JSON body: 400', async () => {
      const self = await signIn(app, 'self@example.com', [EDITOR]);

      const res = await app.inject({
        method: 'PUT',
        url: `/users/${self.id}/photo`,
        cookies: self.cookies,
        headers: { 'content-type': 'application/json' },
        payload: '{"file":"x"}',
      });

      expect(res.statusCode).toBe(400);
    });
  });

  describe('limits and failures', () => {
    it('PATCH and photo share one change budget: the next request is 429', async () => {
      await startWith({ updateLimit: 2 });
      const self = await signIn(app, 'self@example.com', [EDITOR]);

      const patch = await app.inject({
        method: 'PATCH',
        url: `/users/${self.id}`,
        cookies: self.cookies,
        headers: { 'content-type': 'application/json' },
        payload: { displayName: 'Ada' },
      });
      const first = await putPhoto(app, self.id, [filePart(await jpeg())], self);
      const third = await putPhoto(app, self.id, [filePart(await jpeg())], self);

      expect([patch.statusCode, first.statusCode, third.statusCode]).toEqual([200, 200, 429]);
      expect(third.headers['retry-after']).toBeDefined();
    });

    it('storage write fails: 503 photo_storage_unavailable, the profile keeps its photo', async () => {
      await startWith();
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      await putPhoto(app, self.id, [filePart(await jpeg())], self);
      const before = await photoKeyOf(app, self.id);
      jest
        .spyOn(app.get(PhotoStorage), 'write')
        .mockRejectedValue(new PhotoStorageUnavailableError('EIO'));

      const res = await putPhoto(app, self.id, [filePart(await jpeg())], self);

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: 'photo_storage_unavailable' });
      expect(await photoKeyOf(app, self.id)).toBe(before);
      expect(await cleanupJobs(app)).toEqual([]);
    });

    it('the folder lost its marker: 503, the profile keeps its photo, nothing is written', async () => {
      await startWith();
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      await putPhoto(app, self.id, [filePart(await jpeg())], self);
      const before = await photoKeyOf(app, self.id);
      await rm(join(world.photos.dir, PHOTO_STORAGE_MARKER));

      const res = await putPhoto(app, self.id, [filePart(await jpeg())], self);

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: 'photo_storage_unavailable' });
      expect(await photoKeyOf(app, self.id)).toBe(before);
      expect(await storedFiles()).toEqual([before]);
      expect(await cleanupJobs(app)).toEqual([]);
    });

    it('the transaction fails after the write: the new object is removed, nothing queued', async () => {
      await startWith();
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      await putPhoto(app, self.id, [filePart(await jpeg())], self);
      const before = await photoKeyOf(app, self.id);
      jest.spyOn(app.get(UsersService), 'setPhotoKey').mockRejectedValue(new Error('boom'));

      const res = await putPhoto(app, self.id, [filePart(await jpeg())], self);

      expect(res.statusCode).toBe(500);
      expect(await photoKeyOf(app, self.id)).toBe(before);
      expect(await storedFiles()).toEqual([before]);
      expect(await cleanupJobs(app)).toEqual([]);
    });

    it('the cleanup job rolls back with the photo_key change', async () => {
      await startWith();
      const self = await signIn(app, 'self@example.com', [EDITOR]);
      await putPhoto(app, self.id, [filePart(await jpeg())], self);
      const before = await photoKeyOf(app, self.id);
      // Fails after setPhotoKey and enqueue ran: the re-read of the locked row.
      const users = app.get(UsersService);
      const realLock = (id: string): Promise<ProfileRow | null> =>
        UsersService.prototype.findProfileByIdWithLock.call(
          users,
          id,
        ) as Promise<ProfileRow | null>;
      jest
        .spyOn(users, 'findProfileByIdWithLock')
        .mockImplementationOnce(realLock)
        .mockRejectedValueOnce(new Error('boom'));

      const res = await putPhoto(app, self.id, [filePart(await jpeg())], self);

      expect(res.statusCode).toBe(500);
      expect(await photoKeyOf(app, self.id)).toBe(before);
      expect(await cleanupJobs(app)).toEqual([]);
    });
  });

  describe('logs', () => {
    beforeEach(() => startWith());

    it('carry the event and ids, never the object key, the file name or metadata', async () => {
      const logged: unknown[] = [];
      for (const level of ['log', 'warn', 'error'] as const) {
        jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
          logged.push(args);
        });
      }
      const self = await signIn(app, 'self@example.com', [EDITOR]);

      await putPhoto(app, self.id, [filePart(await jpeg())], self);
      await putPhoto(app, self.id, [filePart(await jpeg())], self);
      await putPhoto(app, self.id, [filePart(Buffer.from('<svg/>'), 'image/svg+xml')], self);

      const text = JSON.stringify(logged);
      expect(text).toContain('users_photo_uploaded');
      expect(text).toContain('users_photo_replaced');
      expect(text).toContain('unsupported_type');
      const keys = (await cleanupJobs(app)).map((job) => job.object_key);
      for (const key of [...keys, await photoKeyOf(app, self.id)]) {
        expect(text).not.toContain(key);
      }
      expect(text).not.toMatch(/holiday-secret-name|gps-secret-exif|e2e-photos-/);
    });
  });
});
