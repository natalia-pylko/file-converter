import { randomBytes } from 'node:crypto';

import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';
import { DeletionJobsRepository } from '@/modules/users/deletion/job/deletion-jobs.repository';
import { UserPhotoEraser } from '@/modules/users/photo/user-photo.eraser';

import { tokenOf } from '../../../support/auth-cookies';
import { grant, roleNamesOf } from '../../rbac/rbac-test-kit';
import {
  Actor,
  insertTarget,
  PASSWORD,
  PERMISSION_DENIED,
  resetWorld,
  signIn,
  startViewApp,
  unknownId,
  USER_NOT_FOUND,
  ViewApp,
} from '../users-kit';

const DELETER = 'scn-deleter';
const ADMIN = 'scn-delete-admin';
const MANAGER = 'scn-manager';
const SELF_CONFIRMATION = { statusCode: 403, code: 'self_confirmation_required' };

const newKey = (): string => randomBytes(16).toString('hex');

describe('DELETE /users/:userId (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let admin: Actor;

  beforeEach(async () => {
    world = await startViewApp();
    app = world.app;
    // TRUNCATE users CASCADE also empties deletion_jobs.
    await resetWorld(app);
    await grant(app, DELETER, 'users', ['delete']);
    await grant(app, ADMIN, 'users', ['delete', 'delete_any']);
    await grant(app, MANAGER, 'rbac', 'all');
    admin = await signIn(app, 'admin@example.com', [ADMIN, MANAGER]);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  const remove = (
    id: string,
    actor: Actor | undefined,
    key: string | string[] | null = newKey(),
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'DELETE',
      url: `/users/${id}`,
      cookies: actor?.cookies,
      headers: { ...headers, ...(key === null ? {} : { 'idempotency-key': key }) },
    });

  const target = (email = `${newKey()}@example.com`) => insertTarget(app, email);

  const query = <T>(sql: string, params: unknown[] = []) =>
    app.get(DataSource).query<T[]>(sql, params);
  const jobs = () =>
    query<{ id: string; user_id: string }>('SELECT id, user_id FROM deletion_jobs');
  const statusOf = async (id: string) =>
    (await query<{ status: string }>('SELECT status FROM users WHERE id = $1', [id]))[0].status;

  it('202 with exactly jobId, status and statusUrl; the target is deleting without roles', async () => {
    const victim = await signIn(app, 'victim@example.com', [DELETER]);
    const key = newKey();

    const res = await remove(victim.id, admin, key);

    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({
      jobId: key,
      status: 'queued',
      statusUrl: `/users/${victim.id}/deletion-status`,
    });
    expect(await statusOf(victim.id)).toBe('deleting');
    expect(await roleNamesOf(app, victim.id)).toEqual([]);
    expect(await jobs()).toEqual([{ id: key, user_id: victim.id }]);
  });

  it('an UPPER CASE id is the same user: statusUrl holds the normalized id', async () => {
    const id = await target();

    const res = await remove(id.toUpperCase(), admin);

    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ statusUrl: `/users/${id}/deletion-status` });
  });

  it('503 while user data has no eraser: the target stays active with its roles', async () => {
    await world.app.close();
    await world.photos.cleanup();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    // A plain object has no lifecycle hooks: the photo eraser is never registered.
    world = await startViewApp({ overrides: [{ provide: UserPhotoEraser, useValue: {} }] });
    app = world.app;
    await resetWorld(app);
    await grant(app, DELETER, 'users', ['delete']);
    await grant(app, ADMIN, 'users', ['delete', 'delete_any']);
    admin = await signIn(app, 'admin@example.com', [ADMIN]);
    const victim = await signIn(app, 'victim@example.com', [DELETER]);

    const res = await remove(victim.id, admin);

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ statusCode: 503, code: 'deletion_not_ready' });
    expect(res.body).not.toContain('storage_cleanup_jobs');
    expect(await statusOf(victim.id)).toBe('active');
    expect(await roleNamesOf(app, victim.id)).toEqual([DELETER]);
    expect(await jobs()).toEqual([]);
  });

  it('401 without a session, before the key is looked at', async () => {
    const res = await remove(await target(), undefined, null);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'invalid_session' });
  });

  it('without users@delete → 403 permission_denied even with a bad key', async () => {
    const reader = await signIn(app, 'reader@example.com');

    const res = await remove(await target(), reader, 'bad');

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(PERMISSION_DENIED);
  });

  it.each<[string, string | string[] | null]>([
    ['no key', null],
    ['upper case', 'A'.repeat(32)],
    ['31 characters', 'a'.repeat(31)],
    ['a repeated header', ['a'.repeat(32), 'a'.repeat(32)]],
  ])('%s → 400, nothing written', async (_name, key) => {
    const id = await target();

    const res = await remove(id, admin, key);

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      message: ['Idempotency-Key must be 32 lowercase hex characters'],
    });
    expect(await statusOf(id)).toBe('active');
    expect(await jobs()).toEqual([]);
  });

  it('a malformed userId → 400', async () => {
    const res = await remove('a.b', admin);

    expect(res.statusCode).toBe(400);
  });

  it.each(['own', 'own in UPPER CASE'])(
    '%s id with delete_any → 403 self_confirmation_required, nothing written',
    async (form) => {
      const id = form === 'own' ? admin.id : admin.id.toUpperCase();

      const res = await remove(id, admin);

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject(SELF_CONFIRMATION);
      expect(await statusOf(admin.id)).toBe('active');
      expect(await jobs()).toEqual([]);
    },
  );

  it('without delete_any a missing id is 403, with it 404 (a non-UUID too)', async () => {
    const deleter = await signIn(app, 'deleter@example.com', [DELETER]);

    const denied = await remove(unknownId(), deleter);
    const missing = await remove(unknownId(), admin);
    const notUuid = await remove('abc', admin);

    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual(PERMISSION_DENIED);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual(USER_NOT_FOUND);
    expect(notUuid.statusCode).toBe(404);
    expect(notUuid.json()).toEqual(USER_NOT_FOUND);
  });

  it('a key of another target → 409, also for a target that does not exist', async () => {
    const [first, second] = [await target(), await target()];
    const key = newKey();
    await remove(first, admin, key);

    const res = await remove(second, admin, key);

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'idempotency_key_conflict' });
    expect((await remove(unknownId(), admin, key)).statusCode).toBe(409);
    expect(await statusOf(second)).toBe('active');
  });

  it('a cross-origin call without X-CSRF-Protection → 403 csrf_rejected, nothing written', async () => {
    const id = await target();
    const [origin] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));

    const res = await remove(id, admin, newKey(), { origin });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'csrf_rejected' });
    expect(await statusOf(id)).toBe('active');
  });

  it('CSRF comes before the permission: without users@delete still csrf_rejected', async () => {
    const reader = await signIn(app, 'reader@example.com');
    const [origin] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));

    const res = await remove(await target(), reader, newKey(), { origin });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'csrf_rejected' });
  });

  it('after 202 the target’s access and refresh answer 401', async () => {
    const credentials = { email: 'victim@example.com', password: PASSWORD };
    const victim = await signIn(app, credentials.email, [DELETER]);
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: credentials });
    const refresh = { refresh_token: tokenOf(login, 'refresh_token') };

    expect((await remove(victim.id, admin)).statusCode).toBe(202);

    expect((await remove(admin.id, victim)).statusCode).toBe(401);
    const refreshed = await app.inject({ method: 'POST', url: '/auth/refresh', cookies: refresh });
    expect(refreshed.statusCode).toBe(401);
  });

  it('the email stays taken until the anonymization', async () => {
    const id = await target('kept@example.com');
    await remove(id, admin);

    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'kept@example.com', password: PASSWORD },
    });

    expect(res.statusCode).toBe(409);
  });

  it('a rolled back deletion → 503 without SQL or ids, nothing changed', async () => {
    const id = await target();
    jest
      .spyOn(app.get(DeletionJobsRepository), 'create')
      .mockRejectedValue(new Error(`insert for ${id} failed`));

    const res = await remove(id, admin);

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      statusCode: 503,
      error: 'Service Unavailable',
      message: 'Service temporarily unavailable',
    });
    expect(await statusOf(id)).toBe('active');
  });

  it('the deletion events carry no id, email or key', async () => {
    const id = await target('logged@example.com');
    const key = newKey();
    const logged: unknown[] = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((entry) => void logged.push(entry));
    }

    await remove(id, admin, key);
    await remove(unknownId(), admin, key);

    const events = logged.filter((entry) =>
      String((entry as { event?: string }).event).startsWith('users_deletion_'),
    );
    expect(events).toHaveLength(2);
    const text = JSON.stringify(events);
    expect(text).not.toContain(id);
    expect(text).not.toContain(admin.id);
    expect(text).not.toContain(key);
    expect(text).not.toContain('@');
  });

  it('OpenAPI: every status, the headers, and the guard’s 403 examples survive', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/docs-json' })).json<{
      paths: Record<
        string,
        Record<
          string,
          {
            parameters: { name: string }[];
            responses: Record<string, { content: Record<string, { examples?: object }> }>;
          }
        >
      >;
    }>();
    const operation = doc.paths['/users/{userId}'].delete;
    const examplesOf = (status: string) =>
      Object.keys(operation.responses[status].content['application/json'].examples ?? {});

    expect(Object.keys(operation.responses).sort()).toEqual([
      '202',
      '400',
      '401',
      '403',
      '404',
      '409',
      '429',
      '503',
    ]);
    expect(operation.parameters.map((p) => p.name)).toEqual(
      expect.arrayContaining(['X-CSRF-Protection', 'Idempotency-Key']),
    );
    expect(examplesOf('403')).toEqual(
      expect.arrayContaining(['permissionDenied', 'csrfRejected', 'selfConfirmation']),
    );
    expect(examplesOf('503')).toEqual(
      expect.arrayContaining(['authorizationUnavailable', 'database', 'failed', 'limits']),
    );
  });
});
