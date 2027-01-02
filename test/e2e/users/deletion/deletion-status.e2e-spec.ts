import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource, QueryFailedError } from 'typeorm';

import { DeletionJobsRepository } from '@/modules/users/deletion/job/deletion-jobs.repository';
import { UserDeletionService } from '@/modules/users/deletion/user-deletion.service';

import { grant } from '../../rbac/rbac-test-kit';
import {
  Actor,
  insertTarget,
  PERMISSION_DENIED,
  resetWorld,
  signIn,
  startViewApp,
  unknownId,
  ViewApp,
} from '../users-kit';
import { newKey } from './deletion-kit';

const DELETER = 'scn-deleter';
const ADMIN = 'scn-delete-admin';
const NOT_FOUND = {
  statusCode: 404,
  error: 'Not Found',
  message: 'Deletion not found',
  code: 'deletion_not_found',
};
const STATUS_KEYS = ['createdAt', 'finishedAt', 'jobId', 'status', 'updatedAt'];

describe('GET /users/:userId/deletion-status (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let admin: Actor;
  let victim: string;
  let receipt: string;

  beforeEach(async () => {
    world = await startViewApp();
    app = world.app;
    // TRUNCATE users CASCADE also empties deletion_jobs.
    await resetWorld(app);
    await grant(app, DELETER, 'users', ['delete']);
    await grant(app, ADMIN, 'users', ['delete', 'delete_any']);
    admin = await signIn(app, 'admin@example.com', [ADMIN]);
    victim = await insertTarget(app, 'victim@example.com');
    receipt = newKey();
    await app.get(UserDeletionService).acceptByAdmin(victim, receipt);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  const read = (id: string, actor?: Actor, header?: string | string[]) =>
    app.inject({
      method: 'GET',
      url: `/users/${id}/deletion-status`,
      cookies: actor?.cookies,
      headers: header === undefined ? {} : { 'deletion-receipt': header },
    });

  const query = (sql: string, params: unknown[] = []) => app.get(DataSource).query(sql, params);

  it('200 by receipt without a cookie: exactly the five fields, not finished yet', async () => {
    const res = await read(victim, undefined, receipt);

    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json<object>()).sort()).toEqual(STATUS_KEYS);
    expect(res.json()).toMatchObject({ jobId: receipt, status: 'queued', finishedAt: null });
  });

  it('with a receipt the cookie is not read: a stale or a stranger’s one changes nothing', async () => {
    const stranger = await signIn(app, 'stranger@example.com');

    expect((await read(victim, stranger, receipt)).statusCode).toBe(200);
    expect(
      (await read(victim, { ...stranger, cookies: { access_token: 'x' } }, receipt)).statusCode,
    ).toBe(200);
    expect((await read(victim.toUpperCase(), undefined, receipt)).statusCode).toBe(200);
  });

  it('unknown and foreign receipts give the same 404, whether the user exists or not', async () => {
    const other = await insertTarget(app, 'other@example.com');

    const responses = [
      await read(victim, undefined, newKey()),
      await read(other, undefined, receipt),
      await read(unknownId(), undefined, receipt),
      await read('abc', undefined, receipt),
      // The admin session is no fallback for a wrong receipt.
      await read(victim, admin, newKey()),
    ];

    for (const res of responses) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(NOT_FOUND);
    }
  });

  it.each<[string, string | string[]]>([
    ['upper case', 'A'.repeat(32)],
    ['31 characters', 'a'.repeat(31)],
    ['a repeated header', ['a'.repeat(32), 'a'.repeat(32)]],
    ['a repeated empty header', ['', '']],
  ])('%s → 400, with or without an admin session', async (_name, header) => {
    for (const actor of [undefined, admin]) {
      const res = await read(victim, actor, header);

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({
        message: ['Deletion-Receipt must be 32 lowercase hex characters'],
      });
    }
  });

  it('an empty header is no receipt: 401 without a session, the admin branch with one', async () => {
    const anonymous = await read(victim, undefined, '');

    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ code: 'invalid_session' });
    expect((await read(victim, admin, '')).json()).toMatchObject({ jobId: receipt });
    expect((await read(admin.id, admin, '')).json()).toMatchObject({
      code: 'self_receipt_required',
    });
  });

  it('200 for the admin: the same five fields', async () => {
    const res = await read(victim, admin);

    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json<object>()).sort()).toEqual(STATUS_KEYS);
    expect(res.json()).toMatchObject({ jobId: receipt, status: 'queued' });
  });

  it.each(['own', 'own in UPPER CASE'])('%s id → 403 self_receipt_required', async (form) => {
    const res = await read(form === 'own' ? admin.id : admin.id.toUpperCase(), admin);

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'self_receipt_required' });
  });

  it('without delete_any → 403 for any foreign id; without users@delete too', async () => {
    const deleter = await signIn(app, 'deleter@example.com', [DELETER]);
    const reader = await signIn(app, 'reader@example.com');

    for (const [actor, id] of [
      [deleter, victim],
      [deleter, unknownId()],
      [reader, victim],
    ] as const) {
      const res = await read(id, actor);

      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(PERMISSION_DENIED);
    }
  });

  it('admin: a missing user and a user without a job → 404', async () => {
    const idle = await insertTarget(app, 'idle@example.com');

    for (const id of [unknownId(), idle, 'abc']) {
      const res = await read(id, admin);

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(NOT_FOUND);
    }
  });

  it('admin: a deleting user without a job → 503 deletion_inconsistent', async () => {
    const orphan = await insertTarget(app, 'orphan@example.com', { status: 'deleting' });
    jest.spyOn(Logger.prototype, 'error').mockImplementation();

    const res = await read(orphan, admin);

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'deletion_inconsistent' });
  });

  it.each([
    ['queued', 'lease_until = NULL, finished_at = NULL', null],
    ['running', `lease_until = now() + interval '5 minutes', finished_at = NULL`, null],
    ['failed', 'lease_until = NULL, finished_at = NULL', null],
    [
      'succeeded',
      `lease_until = NULL, finished_at = '2026-01-02T03:04:05Z'`,
      '2026-01-02T03:04:05.000Z',
    ],
  ])('%s: finishedAt only when succeeded, nothing internal', async (status, set, finishedAt) => {
    await query(
      `UPDATE deletion_jobs SET status = '${status}', ${set}, attempts = 3,
         last_error_code = 'storage_down' WHERE id = $1`,
      [receipt],
    );

    const res = await read(victim, undefined, receipt);

    expect(res.json()).toMatchObject({ status, finishedAt });
    expect(Object.keys(res.json<object>()).sort()).toEqual(STATUS_KEYS);
  });

  it('the receipt never reaches the logs', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'warn', 'error', 'debug'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args) => void logged.push(args));
    }

    await read(victim, undefined, receipt);
    await read(unknownId(), undefined, receipt);
    await read(victim, undefined, `${receipt}0`);

    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain(receipt);
  });

  it('a failed lookup → 503, and neither the receipt nor the database error is printed', async () => {
    const error = new QueryFailedError(
      'SELECT * FROM deletion_jobs',
      [receipt, victim],
      Object.assign(new Error(`permission denied for ${victim}`), { code: '42501' }),
    );
    jest.spyOn(app.get(DeletionJobsRepository), 'findByIdAndUserId').mockRejectedValue(error);
    // The process streams, not one logger: whoever prints the error is caught.
    const written: string[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      jest.spyOn(stream, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      });
    }

    const res = await read(victim, undefined, receipt);
    const output = written.join('');
    jest.restoreAllMocks();

    expect(output).not.toContain(receipt);
    // The user id is in the request path of the common log line; the error's own text must not be.
    expect(output).not.toContain('permission denied');
    expect(output).not.toContain('SELECT');
    expect(output).not.toContain('parameters');
    expect(res.statusCode).toBe(503);
    expect(output).toContain('User deletion status lookup failed');
  });

  it('the 61st request of a minute → 429 from its own limit, other routes still answer', async () => {
    for (let i = 0; i < 60; i += 1) {
      expect((await read(victim, undefined, receipt)).statusCode).toBe(200);
    }

    const res = await read(victim, undefined, receipt);

    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after-deletionstatus'])).toBeGreaterThan(0);
    expect((await app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);
  });

  it('OpenAPI: every status, the receipt header and the limit', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/docs-json' })).json<{
      paths: Record<
        string,
        Record<
          string,
          {
            parameters: { name: string; in: string; required?: boolean; description?: string }[];
            responses: Record<
              string,
              { headers?: object; content: Record<string, { examples?: object }> }
            >;
          }
        >
      >;
    }>();
    const operation = doc.paths['/users/{userId}/deletion-status'].get;
    const examplesOf = (status: string) =>
      Object.keys(operation.responses[status].content['application/json'].examples ?? {});

    expect(Object.keys(operation.responses).sort()).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
      '429',
      '503',
    ]);
    const header = operation.parameters.find((p) => p.name === 'Deletion-Receipt');
    expect(header).toMatchObject({ in: 'header', required: false });
    expect(header?.description).toContain('access cookie is not needed');
    expect(examplesOf('400')).toEqual(expect.arrayContaining(['deletionReceipt', 'malformedId']));
    expect(examplesOf('403')).toEqual(expect.arrayContaining(['permissionDenied', 'selfReceipt']));
    expect(examplesOf('503')).toEqual(
      expect.arrayContaining(['authorizationUnavailable', 'database', 'inconsistent', 'limits']),
    );
    expect(Object.keys(operation.responses['429'].headers ?? {})).toEqual([
      'Retry-After',
      'Retry-After-deletionStatus',
    ]);
  });
});
