import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { UserStatus } from '@/modules/users/user-status.enum';

// Raw SQL on purpose: the admin API comes in 05b. Every change bumps the version, as the course requires.

const RBAC_TABLES = [
  'grant_actions',
  'grants',
  'permission_actions',
  'permissions',
  'user_roles',
  'roles',
];

const db = (app: INestApplication): DataSource => app.get(DataSource);

/** Bumps the policy version; returns the new one. */
export async function bumpVersion(app: INestApplication): Promise<number> {
  const [[row]] = await db(app).query<[{ version: string }[], number]>(
    `UPDATE "rbac_policy_state" SET "version" = "version" + 1, "updated_at" = now() WHERE "id" = 1 RETURNING "version"`,
  );
  return Number(row.version);
}

/** Empties the RBAC configuration (not rbac_policy_state) and bumps the version. */
export async function resetRbac(app: INestApplication): Promise<void> {
  await db(app).query(`TRUNCATE TABLE ${RBAC_TABLES.map((t) => `"${t}"`).join(', ')}`);
  await bumpVersion(app);
}

async function upsertId(app: INestApplication, sql: string, params: unknown[]): Promise<string> {
  const [row] = await db(app).query<{ id: string }[]>(sql, params);
  return row.id;
}

const roleId = (app: INestApplication, name: string) =>
  upsertId(
    app,
    `INSERT INTO "roles" ("name") VALUES ($1)
     ON CONFLICT ON CONSTRAINT "uq_roles_name" DO UPDATE SET "name" = EXCLUDED."name" RETURNING "id"`,
    [name],
  );

const permissionId = (app: INestApplication, name: string) =>
  upsertId(
    app,
    `INSERT INTO "permissions" ("name") VALUES ($1)
     ON CONFLICT ON CONSTRAINT "uq_permissions_name" DO UPDATE SET "name" = EXCLUDED."name" RETURNING "id"`,
    [name],
  );

/** Creates the action of a permission if it is missing; bumps the version. */
export async function addAction(
  app: INestApplication,
  permissionName: string,
  action: string,
): Promise<string> {
  const id = await actionId(app, await permissionId(app, permissionName), action);
  await bumpVersion(app);
  return id;
}

const actionId = (app: INestApplication, permission: string, name: string) =>
  upsertId(
    app,
    `INSERT INTO "permission_actions" ("permission_id", "name") VALUES ($1, $2)
     ON CONFLICT ON CONSTRAINT "uq_permission_actions_permission_id_name"
     DO UPDATE SET "name" = EXCLUDED."name" RETURNING "id"`,
    [permission, name],
  );

/** Gives a role a permission (creating role, permission and actions if missing); bumps the version. */
export async function grant(
  app: INestApplication,
  roleName: string,
  permissionName: string,
  actions: string[] | 'all',
): Promise<void> {
  const role = await roleId(app, roleName);
  const permission = await permissionId(app, permissionName);
  const all = actions === 'all';
  const grantId = await upsertId(
    app,
    `INSERT INTO "grants" ("role_id", "permission_id", "all_actions") VALUES ($1, $2, $3)
     ON CONFLICT ON CONSTRAINT "uq_grants_role_id_permission_id"
     DO UPDATE SET "all_actions" = EXCLUDED."all_actions" RETURNING "id"`,
    [role, permission, all],
  );
  await db(app).query(`DELETE FROM "grant_actions" WHERE "grant_id" = $1`, [grantId]);
  for (const action of all ? [] : actions) {
    const permissionActionId = await actionId(app, permission, action);
    await db(app).query(
      `INSERT INTO "grant_actions" ("grant_id", "permission_action_id") VALUES ($1, $2)`,
      [grantId, permissionActionId],
    );
  }
  await bumpVersion(app);
}

/** Assigns a role (creating it if missing); bumps the version. */
export async function assignRole(
  app: INestApplication,
  userId: string,
  roleName: string,
): Promise<void> {
  const role = await roleId(app, roleName);
  await db(app).query(
    `INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [userId, role],
  );
  await bumpVersion(app);
}

/** Removes a role from a user; bumps the version. */
export async function unassignRole(
  app: INestApplication,
  userId: string,
  roleName: string,
): Promise<void> {
  await db(app).query(
    `DELETE FROM "user_roles" WHERE "user_id" = $1
     AND "role_id" = (SELECT "id" FROM "roles" WHERE "name" = $2)`,
    [userId, roleName],
  );
  await bumpVersion(app);
}

/** Inserts a user straight into the table; the password hash is a placeholder (no login), none if deleted. */
export async function insertUser(
  app: INestApplication,
  email: string,
  status: `${UserStatus}`,
): Promise<string> {
  return upsertId(
    app,
    `INSERT INTO "users" ("email", "password_hash", "status") VALUES ($1, $3, $2) RETURNING "id"`,
    [email, status, status === 'deleted' ? null : 'not-a-hash'],
  );
}

/** Role names of a user, sorted. */
export async function roleNamesOf(app: INestApplication, userId: string): Promise<string[]> {
  const rows = await db(app).query<{ name: string }[]>(
    `SELECT r."name" FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."role_id"
     WHERE ur."user_id" = $1 ORDER BY r."name"`,
    [userId],
  );
  return rows.map((r) => r.name);
}

/** The whole configuration as `role: permission=all|action,action`, sorted. */
export async function describeConfig(app: INestApplication): Promise<string[]> {
  const rows = await db(app).query<{ line: string }[]>(
    `SELECT r."name" || ': ' || p."name" || '=' ||
       CASE WHEN g."all_actions" THEN 'all'
            ELSE (SELECT string_agg(pa."name", ',' ORDER BY pa."name")
                  FROM "grant_actions" ga JOIN "permission_actions" pa ON pa."id" = ga."permission_action_id"
                  WHERE ga."grant_id" = g."id") END AS "line"
     FROM "grants" g JOIN "roles" r ON r."id" = g."role_id" JOIN "permissions" p ON p."id" = g."permission_id"
     ORDER BY 1`,
  );
  return rows.map((r) => r.line);
}

/** `permission: action,action`, sorted. */
export async function describePermissions(app: INestApplication): Promise<string[]> {
  const rows = await db(app).query<{ line: string }[]>(
    `SELECT p."name" || ': ' || string_agg(pa."name", ',' ORDER BY pa."name") AS "line"
     FROM "permissions" p JOIN "permission_actions" pa ON pa."permission_id" = p."id"
     GROUP BY p."name" ORDER BY 1`,
  );
  return rows.map((r) => r.line);
}

export async function readVersion(app: INestApplication): Promise<number> {
  const [row] = await db(app).query<{ version: string }[]>(
    `SELECT "version" FROM "rbac_policy_state" WHERE "id" = 1`,
  );
  return Number(row.version);
}
