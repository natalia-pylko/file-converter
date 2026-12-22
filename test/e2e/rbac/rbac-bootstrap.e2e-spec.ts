import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { AuthorizationPolicy } from '@/core/access/authorization-policy';
import { RbacBootstrap } from '@/modules/rbac/bootstrap/rbac-bootstrap';
import { RbacPolicyRepository } from '@/modules/rbac/policy/rbac-policy.repository';
import {
  ROLE_ADMIN,
  ROLE_ADMIN_DESCRIPTION,
  ROLE_USER,
  ROLE_USER_DESCRIPTION,
} from '@/modules/rbac/rbac.constants';
import { RbacSettings } from '@/modules/rbac/rbac-settings';
import { RbacSnapshotStore } from '@/modules/rbac/policy/rbac-snapshot.store';

import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';

import {
  addAction,
  assignRole,
  describeConfig,
  describePermissions,
  grant,
  insertUser,
  readVersion,
  resetRbac,
  roleNamesOf,
  unassignRole,
} from './rbac-test-kit';

const COURSE_CONFIG = [
  'admin: rbac=all',
  'admin: transformations=all',
  'admin: users=all',
  'user: transformations=convert,download,history',
  'user: users=delete,read,update',
];
const TRANSFORMATIONS = 'transformations: convert,download,download_any,history,history_any';
const COURSE_PERMISSIONS = [
  'rbac: manage',
  TRANSFORMATIONS,
  'users: delete,delete_any,list,read,read_any,update,update_any',
];
const UNKNOWN_ID = '0b6f3a52-6a0e-4a43-9d36-2a3c8f1d7e11';

/** RbacSettings without `readonly`: only tests change settings at runtime. */
type MutableRbacSettings = { -readonly [K in keyof RbacSettings]: RbacSettings[K] };

describe('RBAC bootstrap (e2e)', () => {
  let app: NestFastifyApplication;
  let settings: MutableRbacSettings;
  let adminId: string;
  let activeIds: string[];
  let pendingId: string;

  const startApp = () =>
    createTestApp({ overrides: [{ provide: RbacSettings, useValue: settings }] });
  const runBootstrap = (target: NestFastifyApplication = app) =>
    target.get(RbacBootstrap).onApplicationBootstrap();

  beforeEach(async () => {
    settings = { bootstrapAdminUserId: undefined };
    app = await startApp();
    await truncateTables(app, 'email_confirmations', 'users');
    await resetRbac(app);
    adminId = await insertUser(app, 'boot-admin@example.com', 'active');
    activeIds = [
      await insertUser(app, 'boot-a@example.com', 'active'),
      await insertUser(app, 'boot-b@example.com', 'active'),
    ];
    pendingId = await insertUser(app, 'boot-pending@example.com', 'pending');
    settings.bootstrapAdminUserId = adminId;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('empty config → course roles and grants; admin first, active users get `user`; version + 1', async () => {
    const before = await readVersion(app);

    await runBootstrap();

    expect(await describePermissions(app)).toEqual(COURSE_PERMISSIONS);
    expect(await describeConfig(app)).toEqual(COURSE_CONFIG);
    expect(await roleNamesOf(app, adminId)).toEqual(['admin']);
    for (const id of activeIds) {
      expect(await roleNamesOf(app, id)).toEqual(['user']);
    }
    expect(await roleNamesOf(app, pendingId)).toEqual([]);
    expect(await readVersion(app)).toBe(before + 1);
  });

  it('system roles get a default description', async () => {
    await runBootstrap();

    const roles: { name: string; description: string | null }[] = await app
      .get(DataSource)
      .query(`SELECT "name", "description" FROM "roles" ORDER BY "name"`);
    expect(roles).toEqual([
      { name: ROLE_ADMIN, description: ROLE_ADMIN_DESCRIPTION },
      { name: ROLE_USER, description: ROLE_USER_DESCRIPTION },
    ]);
  });

  it('access through the real policy: admin has rbac@manage, user only own users actions', async () => {
    await runBootstrap();
    const policy = app.get(AuthorizationPolicy);

    expect((await policy.authorize(adminId, 'rbac', 'manage')).allowed).toBe(true);
    expect((await policy.authorize(adminId, 'users', 'delete_any')).allowed).toBe(true);
    expect((await policy.authorize(activeIds[0], 'rbac', 'manage')).allowed).toBe(false);
    expect((await policy.authorize(activeIds[0], 'users', 'read')).allowed).toBe(true);
    expect((await policy.authorize(activeIds[0], 'users', 'read_any')).allowed).toBe(false);
    expect((await policy.authorize(pendingId, 'users', 'read')).allowed).toBe(false);
  });

  it('a re-run reassigns nothing (a role removed by hand stays removed); version unchanged', async () => {
    await runBootstrap();
    await unassignRole(app, activeIds[0], 'user');
    const before = await readVersion(app);

    await runBootstrap();

    expect(await roleNamesOf(app, activeIds[0])).toEqual([]);
    expect(await describeConfig(app)).toEqual(COURSE_CONFIG);
    expect(await readVersion(app)).toBe(before);
  });

  it.each([
    ['not_configured', 'none'],
    ['user_not_found', 'unknown'],
    ['user_not_active', 'pending'],
  ] as const)('%s → warn with the reason, still seeded, snapshot ready', async (reason, who) => {
    const userId: string | undefined = { none: undefined, unknown: UNKNOWN_ID, pending: pendingId }[
      who
    ];
    settings.bootstrapAdminUserId = userId;
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    await expect(runBootstrap()).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'rbac_bootstrap_admin_skipped',
        reason,
        ...(userId ? { userId } : {}),
      }),
    );
    expect(await describeConfig(app)).toEqual(COURSE_CONFIG);
    expect(await roleNamesOf(app, adminId)).toEqual(['user']);
    expect(await roleNamesOf(app, pendingId)).toEqual([]);
    expect(app.get(RbacSnapshotStore).ready()).toBe(true);
  });

  it('safety net: config exists, no admin, the env user became active → admin, version + 1', async () => {
    settings.bootstrapAdminUserId = pendingId;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await runBootstrap();
    await app
      .get(DataSource)
      .query(`UPDATE "users" SET "status" = 'active' WHERE "id" = $1`, [pendingId]);
    const before = await readVersion(app);

    await runBootstrap();

    expect(await roleNamesOf(app, pendingId)).toEqual(['admin']);
    expect(await readVersion(app)).toBe(before + 1);
  });

  it('safety net: the admin role lost rbac@manage → warn admin_role_lacks_manage', async () => {
    settings.bootstrapAdminUserId = undefined;
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await runBootstrap();
    await app.get(DataSource).query(
      `DELETE FROM "grants" g USING "roles" r, "permissions" p
       WHERE g."role_id" = r."id" AND g."permission_id" = p."id" AND r."name" = 'admin' AND p."name" = 'rbac'`,
    );
    settings.bootstrapAdminUserId = adminId;
    warn.mockClear();

    await runBootstrap();

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'admin_role_lacks_manage', userId: adminId }),
    );
  });

  it('a failure mid-seed rolls everything back: no config, version unchanged', async () => {
    jest
      .spyOn(RbacPolicyRepository.prototype, 'assignRoleToActiveUsersWithoutRoles')
      .mockRejectedValue(new Error('boom'));
    const before = await readVersion(app);

    await expect(app.get(RbacBootstrap).seedInTransaction()).rejects.toThrow('boom');

    expect(await describeConfig(app)).toEqual([]);
    expect(await describePermissions(app)).toEqual([]);
    expect(await roleNamesOf(app, adminId)).toEqual([]);
    expect(await readVersion(app)).toBe(before);
  });

  describe('module permission `transformations`', () => {
    const query = (sql: string) => app.get(DataSource).query<unknown[]>(sql);
    const ready = () => app.inject({ method: 'GET', url: '/health/ready' });
    /** Roles as an earlier release left them, without the new permission. */
    const givenRoles = async (...roles: ('user' | 'admin')[]) => {
      if (roles.includes('user')) await grant(app, 'user', 'users', ['read']);
      if (roles.includes('admin')) {
        await grant(app, 'admin', 'rbac', 'all');
        await assignRole(app, adminId, 'admin');
      }
    };
    const transformationsConfig = async () =>
      (await describeConfig(app)).filter((line) => line.includes('transformations'));

    it('roles exist without it → created with the default grants; version + 1', async () => {
      await givenRoles('user', 'admin');
      const before = await readVersion(app);

      await runBootstrap();

      expect(await describePermissions(app)).toContain(TRANSFORMATIONS);
      expect(await describeConfig(app)).toEqual([
        'admin: rbac=all',
        'admin: transformations=all',
        'user: transformations=convert,download,history',
        'user: users=read',
      ]);
      expect(await readVersion(app)).toBe(before + 1);
    });

    it('a restart does not return a removed grant; version unchanged', async () => {
      await runBootstrap();
      await query(
        `DELETE FROM "grants" g USING "roles" r, "permissions" p
         WHERE g."role_id" = r."id" AND g."permission_id" = p."id"
           AND r."name" = 'user' AND p."name" = 'transformations'`,
      );
      const before = await readVersion(app);

      await runBootstrap();

      expect(await transformationsConfig()).toEqual(['admin: transformations=all']);
      expect(await readVersion(app)).toBe(before);
    });

    it('created by an admin by hand → left as it is', async () => {
      await givenRoles('user', 'admin');
      await addAction(app, 'transformations', 'convert');
      const before = await readVersion(app);

      await runBootstrap();

      expect(await describePermissions(app)).toContain('transformations: convert');
      expect(await transformationsConfig()).toEqual([]);
      expect(await readVersion(app)).toBe(before);
    });

    it('no `admin` role → only `user` gets it', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      await givenRoles('user');

      await runBootstrap();

      expect(await transformationsConfig()).toEqual([
        'user: transformations=convert,download,history',
      ]);
    });

    it('no `user` role → no permission, readiness 503; the next start with the role creates it', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      await givenRoles('admin');
      const before = await readVersion(app);

      await runBootstrap();

      expect(await transformationsConfig()).toEqual([]);
      expect((await describePermissions(app)).join()).not.toContain('transformations');
      expect(await readVersion(app)).toBe(before);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'rbac_module_permission_skipped' }),
      );
      const down = await ready();
      expect(down.statusCode).toBe(503);
      expect(down.json()).toMatchObject({
        details: { rbac: { status: 'up' }, defaultRole: { status: 'down' } },
      });

      await givenRoles('user');
      await runBootstrap();

      expect(await transformationsConfig()).toHaveLength(2);
      expect((await ready()).statusCode).toBe(200);
    });

    it('two instances start in parallel on existing roles → one permission, version + 1', async () => {
      const other = await startApp();
      try {
        await resetRbac(app);
        await givenRoles('user', 'admin');
        const before = await readVersion(app);
        const error = jest.spyOn(Logger.prototype, 'error');

        await Promise.all([runBootstrap(), runBootstrap(other)]);

        expect(error).not.toHaveBeenCalled();
        expect(await transformationsConfig()).toHaveLength(2);
        expect(await readVersion(app)).toBe(before + 1);
      } finally {
        await other.close();
      }
    });
  });

  it('safety net: an active admin already exists → nothing changes', async () => {
    await runBootstrap();
    settings.bootstrapAdminUserId = activeIds[0];
    const before = await readVersion(app);

    await runBootstrap();

    expect(await roleNamesOf(app, activeIds[0])).toEqual(['user']);
    expect(await readVersion(app)).toBe(before);
  });

  it('two instances bootstrap in parallel → one copy of the data, no errors', async () => {
    const other = await startApp();
    try {
      await resetRbac(app);
      const before = await readVersion(app);
      const error = jest.spyOn(Logger.prototype, 'error');

      await Promise.all([runBootstrap(), runBootstrap(other)]);

      expect(error).not.toHaveBeenCalled();
      expect(await describePermissions(app)).toEqual(COURSE_PERMISSIONS);
      expect(await describeConfig(app)).toEqual(COURSE_CONFIG);
      expect(await roleNamesOf(app, adminId)).toEqual(['admin']);
      expect(await readVersion(app)).toBe(before + 1);
    } finally {
      await other.close();
    }
  });
});

describe('RBAC bootstrap failure at startup (e2e)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('a failing seed is logged as rbac_bootstrap_failed; the app still starts', async () => {
    jest
      .spyOn(RbacPolicyRepository.prototype, 'isConfigEmpty')
      .mockRejectedValue(new Error('relation "roles" does not exist'));
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    const app = await createTestApp();
    try {
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'rbac_bootstrap_failed', errorName: 'Error' }),
        expect.any(String),
      );
      expect((await app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
