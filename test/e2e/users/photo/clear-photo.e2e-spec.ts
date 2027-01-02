import { readdir } from 'node:fs/promises';

import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { PhotoStorage } from '@/modules/users/common/photo-storage';
import { PHOTO_STORAGE_MARKER } from '@/modules/users/common/photo-storage.constants';
import { PhotoStorageUnavailableError } from '@/modules/users/common/photo-storage.types';
import { StorageCleanupJobsRepository } from '@/modules/users/photo/cleanup/storage-cleanup-jobs.repository';

import { truncateTables } from '../../../support/db-utils';
import { grant } from '../../rbac/rbac-test-kit';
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
} from '../users-kit';
import { cleanupJobs, filePart, jpeg, photoKeyOf, putPhoto } from './photo-kit';

const EDITOR = 'scn-editor';
const ADMIN = 'scn-user-admin';

describe('DELETE /users/:userId/photo (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;

  const clear = (id: string, actor?: Actor) =>
    app.inject({ method: 'DELETE', url: `/users/${id}/photo`, cookies: actor?.cookies });

  const updatedAtOf = async (id: string) => {
    const [row] = await app
      .get(DataSource)
      .query<{ updated_at: Date }[]>('SELECT updated_at FROM users WHERE id = $1', [id]);
    return row.updated_at;
  };

  const start = async (options: Parameters<typeof startViewApp>[0] = {}) => {
    world = await startViewApp(options);
    app = world.app;
    await resetWorld(app);
    await truncateTables(app, 'storage_cleanup_jobs');
    await grant(app, EDITOR, 'users', ['read', 'update']);
    await grant(app, ADMIN, 'users', ['read', 'update', 'update_any']);
  };

  beforeEach(() => start());

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  it('Self: 204 without a body, the link is gone at once, the object is queued', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    await putPhoto(app, self.id, [filePart(await jpeg())], self);
    const key = await photoKeyOf(app, self.id);
    const before = await updatedAtOf(self.id);

    const res = await clear(self.id, self);

    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect(await photoKeyOf(app, self.id)).toBeNull();
    expect((await updatedAtOf(self.id)).getTime()).toBeGreaterThan(before.getTime());
    expect((await getAs(app, `/users/${self.id}`, self)).json()).toMatchObject({ photoUrl: null });
    expect(await cleanupJobs(app)).toEqual([
      { object_key: key, reason: 'photo_cleared', status: 'queued' },
    ]);
    // The worker removes it, not the request.
    expect(await readdir(world.photos.dir)).toEqual([PHOTO_STORAGE_MARKER, key]);
  });

  it('no photo: 204 and nothing changes, updatedAt included', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    const before = await updatedAtOf(self.id);

    const res = await clear(self.id, self);

    expect(res.statusCode).toBe(204);
    expect(await updatedAtOf(self.id)).toEqual(before);
    expect(await cleanupJobs(app)).toEqual([]);
  });

  it('the storage is not needed: it is down, the photo is still removed', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    await putPhoto(app, self.id, [filePart(await jpeg())], self);
    const storage = app.get(PhotoStorage);
    const failure = new PhotoStorageUnavailableError('EIO');
    jest.spyOn(storage, 'delete').mockRejectedValue(failure);
    jest.spyOn(storage, 'write').mockRejectedValue(failure);

    const res = await clear(self.id, self);

    expect(res.statusCode).toBe(204);
    expect(await photoKeyOf(app, self.id)).toBeNull();
  });

  it('no users@update: 403', async () => {
    const self = await signIn(app, 'self@example.com');

    const res = await clear(self.id, self);

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(PERMISSION_DENIED);
  });

  it('someone else without update_any: the same 403 for an existing and a made-up id', async () => {
    const editor = await signIn(app, 'editor@example.com', [EDITOR]);
    const targetId = await insertTarget(app, 'target@example.com', { photoKey: 'kept' });

    for (const id of [targetId, unknownId()]) {
      const res = await clear(id, editor);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
    }
    expect(await photoKeyOf(app, targetId)).toBe('kept');
  });

  it('admin: 204 for someone else, 404 for a made-up id', async () => {
    const admin = await signIn(app, 'admin@example.com', [ADMIN]);
    const targetId = await insertTarget(app, 'target@example.com', {
      status: 'blocked',
      photoKey: 'old',
    });

    expect((await clear(targetId, admin)).statusCode).toBe(204);
    expect(await photoKeyOf(app, targetId)).toBeNull();

    const missing = await clear(unknownId(), admin);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual(USER_NOT_FOUND);
  });

  it.each(['pending', 'deleting', 'deleted'])(
    'target %s: 409, nothing is changed or queued',
    async (status) => {
      const admin = await signIn(app, 'admin@example.com', [ADMIN]);
      const targetId = await insertTarget(app, 'target@example.com', { status, photoKey: 'kept' });

      const res = await clear(targetId, admin);

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'user_not_editable' });
      expect(await photoKeyOf(app, targetId)).toBe(status === 'deleted' ? null : 'kept');
      expect(await cleanupJobs(app)).toEqual([]);
    },
  );

  it('the cleanup job fails: the link is kept, nothing half-done', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    await putPhoto(app, self.id, [filePart(await jpeg())], self);
    const key = await photoKeyOf(app, self.id);
    jest
      .spyOn(app.get(StorageCleanupJobsRepository), 'enqueue')
      .mockRejectedValue(new Error('boom'));

    const res = await clear(self.id, self);

    expect(res.statusCode).toBe(500);
    expect(await photoKeyOf(app, self.id)).toBe(key);
    expect(await cleanupJobs(app)).toEqual([]);
  });

  it('shares the change budget with PATCH and PUT: the next request is 429', async () => {
    await world.app.close();
    await world.photos.cleanup();
    await start({ updateLimit: 2 });
    const self = await signIn(app, 'self@example.com', [EDITOR]);

    await putPhoto(app, self.id, [filePart(await jpeg())], self);
    const first = await clear(self.id, self);
    const second = await clear(self.id, self);

    expect([first.statusCode, second.statusCode]).toEqual([204, 429]);
  });

  it('logs the clearing and the no-op without the object key', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      });
    }
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    await putPhoto(app, self.id, [filePart(await jpeg())], self);
    const key = await photoKeyOf(app, self.id);

    await clear(self.id, self);
    await clear(self.id, self);

    const text = JSON.stringify(logged);
    expect(text).toContain('users_photo_cleared');
    expect(text).toContain('users_photo_clear_noop');
    expect(text).not.toContain(key);
  });
});
