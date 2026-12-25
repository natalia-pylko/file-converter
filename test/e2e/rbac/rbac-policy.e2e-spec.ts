import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { runInTransaction } from 'typeorm-transactional';

import { RbacPolicyRepository } from '@/modules/rbac/policy/rbac-policy.repository';

import { tokenOf } from '../../support/auth-cookies';
import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';
import {
  AuthorizationTestModule,
  handled,
  PROTECTED_URL,
} from '../authorization/authorization-test.module';

import {
  addAction,
  assignRole,
  bumpVersion,
  grant,
  resetRbac,
  unassignRole,
} from './rbac-test-kit';

const valid = { email: 'rbac-user@example.com', password: 'Secret123' };
const PERMISSION_DENIED = {
  statusCode: 403,
  error: 'Forbidden',
  message: 'Not allowed',
  code: 'permission_denied',
};
const AUTHORIZATION_UNAVAILABLE = {
  statusCode: 503,
  error: 'Service Unavailable',
  message: 'Access cannot be checked right now, try again later',
  code: 'authorization_unavailable',
};

// The real RbacAuthorizationPolicy: no override of AuthorizationPolicy anywhere in this file.
describe('RBAC policy behind the guard (e2e)', () => {
  let app: NestFastifyApplication;
  let accessToken: string;
  let userId: string;

  const readAs = (target: NestFastifyApplication = app) =>
    target.inject({ method: 'GET', url: PROTECTED_URL, cookies: { access_token: accessToken } });

  // A fresh app per test: closing the second instance leaves the shared
  // typeorm-transactional DataSource closed for an app that lives on.
  beforeEach(async () => {
    app = await createTestApp({ imports: [AuthorizationTestModule] });
    await truncateTables(app, 'email_confirmations', 'users');
    await resetRbac(app);
    await app.inject({ method: 'POST', url: '/auth/register', payload: valid });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: valid });
    accessToken = tokenOf(login, 'access_token');
    [{ id: userId }] = await app
      .get(DataSource)
      .query<{ id: string }[]>('SELECT id FROM users WHERE email = $1', [valid.email]);
    handled.length = 0;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('no roles → 403 permission_denied; the handler does not run', async () => {
    const res = await readAs();

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(PERMISSION_DENIED);
    expect(handled).toEqual([]);
  });

  it('a role with the action → 200', async () => {
    await grant(app, 'reader', 'test', ['read']);
    await assignRole(app, userId, 'reader');

    const res = await readAs();

    expect(res.statusCode).toBe(200);
    expect(handled).toEqual(['whoAmI']);
  });

  it('a specific list without the action → 403', async () => {
    await grant(app, 'writer', 'test', ['write']);
    await assignRole(app, userId, 'writer');

    expect((await readAs()).statusCode).toBe(403);
  });

  it('two roles: the union of their grants decides', async () => {
    await grant(app, 'writer', 'test', ['write']);
    await grant(app, 'reader', 'test', ['read']);
    await assignRole(app, userId, 'writer');
    expect((await readAs()).statusCode).toBe(403);

    await assignRole(app, userId, 'reader');

    expect((await readAs()).statusCode).toBe(200);
  });

  it('all_actions covers an action added to the permission later', async () => {
    await addAction(app, 'test', 'write');
    await grant(app, 'admin', 'test', 'all');
    await assignRole(app, userId, 'admin');

    await addAction(app, 'test', 'read');

    expect((await readAs()).statusCode).toBe(200);
  });

  it('a removed role stops the next request without a new JWT', async () => {
    await grant(app, 'reader', 'test', ['read']);
    await assignRole(app, userId, 'reader');
    expect((await readAs()).statusCode).toBe(200);

    await unassignRole(app, userId, 'reader');

    const res = await readAs();
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(PERMISSION_DENIED);
  });

  it('two apps on one DB: a change + version is seen by the other app on its next request', async () => {
    const other = await createTestApp({ imports: [AuthorizationTestModule] });
    try {
      await grant(app, 'reader', 'test', ['read']);
      await assignRole(app, userId, 'reader');
      expect((await readAs()).statusCode).toBe(200);
      expect((await readAs(other)).statusCode).toBe(200);

      await unassignRole(app, userId, 'reader');

      expect((await readAs(other)).statusCode).toBe(403);
      expect((await readAs()).statusCode).toBe(403);
    } finally {
      await other.close();
    }
  });

  it('the version cannot be read → 503 rbac_version; no old rights', async () => {
    await grant(app, 'reader', 'test', ['read']);
    await assignRole(app, userId, 'reader');
    expect((await readAs()).statusCode).toBe(200);
    handled.length = 0;
    jest
      .spyOn(app.get(RbacPolicyRepository), 'readVersion')
      .mockRejectedValue(new Error('Connection terminated unexpectedly'));
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    const res = await readAs();

    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual(AUTHORIZATION_UNAVAILABLE);
    expect(handled).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'authorization_unavailable', dependency: 'rbac_version' }),
    );
  });

  it('a broken link → 503 rbac_snapshot until fixed + version, then 200', async () => {
    await grant(app, 'reader', 'test', ['read']);
    await assignRole(app, userId, 'reader');
    expect((await readAs()).statusCode).toBe(200);
    handled.length = 0;
    const db = app.get(DataSource);
    await db.query(`DELETE FROM "grant_actions"`);
    await bumpVersion(app);
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    const broken = await readAs();

    expect(broken.statusCode).toBe(503);
    expect(broken.json()).toEqual(AUTHORIZATION_UNAVAILABLE);
    expect(handled).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'rbac_snapshot_reload_failed',
        reason: 'grant_without_actions',
      }),
      expect.any(String),
    );
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'authorization_unavailable', dependency: 'rbac_snapshot' }),
    );
    // Same version, still broken: the old snapshot is not used.
    expect((await readAs()).statusCode).toBe(503);

    await grant(app, 'reader', 'test', ['read']);

    expect((await readAs()).statusCode).toBe(200);
  });
});

describe('RbacPolicyRepository (e2e)', () => {
  let app: NestFastifyApplication;
  let repository: RbacPolicyRepository;
  let db: DataSource;

  const updatedAt = async (): Promise<Date> => {
    const [row] = await db.query<{ updated_at: Date }[]>(
      `SELECT "updated_at" FROM "rbac_policy_state" WHERE "id" = 1`,
    );
    return row.updated_at;
  };

  beforeAll(async () => {
    app = await createTestApp();
    repository = app.get(RbacPolicyRepository);
    db = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('bumpVersion: version + 1 and a fresh updated_at', async () => {
    const before = await repository.readVersion();
    const stampBefore = await updatedAt();

    const after = await runInTransaction(() => repository.bumpVersion());

    expect(after).toBe(before + 1);
    expect(await repository.readVersion()).toBe(after);
    expect((await updatedAt()).getTime()).toBeGreaterThan(stampBefore.getTime());
  });

  it('lockState: a second writer waits for the first COMMIT', async () => {
    const start = await repository.readVersion();
    let releaseFirst!: () => void;
    let first!: Promise<unknown>;
    const firstHoldsLock = new Promise<void>((resolve) => {
      first = runInTransaction(async () => {
        await repository.lockState();
        resolve();
        await new Promise<void>((release) => (releaseFirst = release));
        await repository.bumpVersion();
      });
    });
    await firstHoldsLock;

    let secondSaw: number | undefined;
    const second = runInTransaction(async () => {
      secondSaw = await repository.lockState();
      return repository.bumpVersion();
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(secondSaw).toBeUndefined();

    releaseFirst();

    await first;
    expect(await second).toBe(start + 2);
    expect(secondSaw).toBe(start + 1);
  });

  it('readSnapshotRows: inside a write transaction still reads only committed rows', async () => {
    await resetRbac(app);
    const committed = await repository.readVersion();

    const seen = await runInTransaction(async () => {
      await repository.bumpVersion();
      return repository.readSnapshotRows();
    });

    expect(seen.version).toBe(committed);
  });

  it('readSnapshotRows: the version and rows of the same moment', async () => {
    await resetRbac(app);
    await grant(app, 'reader', 'test', ['read']);
    const version = await repository.readVersion();

    const { version: read, rows } = await repository.readSnapshotRows();

    expect(read).toBe(version);
    expect(rows.permissions.map((p) => p.name)).toEqual(['test']);
    expect(rows.grants).toEqual([
      expect.objectContaining({ allActions: false, permissionId: rows.permissions[0].id }),
    ]);
    expect(rows.grantActions).toHaveLength(1);
  });
});
