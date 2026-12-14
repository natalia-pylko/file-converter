import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { isUniqueViolation } from '@/core/database/postgres-errors';
import { RBAC_POLICY_STATE_SINGLE_ROW_CHECK } from '@/modules/rbac/entities/rbac-policy-state.entity';
import { ROLES_NAME_UNIQUE } from '@/modules/rbac/entities/role.entity';
import { USER_ROLES_ROLE_FK } from '@/modules/rbac/entities/user-role.entity';

import { createTestApp } from '../../support/create-test-app';

// Other e2e share the DB: every row is created with a unique name and removed in afterEach.
describe('RBAC schema (e2e)', () => {
  let app: NestFastifyApplication;
  let db: DataSource;
  let roleIds: string[];
  let userIds: string[];

  const insertRole = async (name: string): Promise<string> => {
    const [row] = await db.query<{ id: string }[]>(
      `INSERT INTO "roles" ("name") VALUES ($1) RETURNING "id"`,
      [name],
    );
    roleIds.push(row.id);
    return row.id;
  };

  const insertUser = async (): Promise<string> => {
    const [row] = await db.query<{ id: string }[]>(
      `INSERT INTO "users" ("email", "password_hash") VALUES ($1, 'x') RETURNING "id"`,
      [`rbac-schema-${Date.now()}-${userIds.length}@example.com`],
    );
    userIds.push(row.id);
    return row.id;
  };

  const uniqueName = (label: string) => `test-${label}-${Date.now()}`;

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DataSource);
  });

  beforeEach(() => {
    roleIds = [];
    userIds = [];
  });

  afterEach(async () => {
    // Users first: their user_roles rows cascade, then the roles are free to delete.
    if (userIds.length > 0) {
      await db.query(`DELETE FROM "users" WHERE "id" = ANY($1)`, [userIds]);
    }
    if (roleIds.length > 0) {
      await db.query(`DELETE FROM "roles" WHERE "id" = ANY($1)`, [roleIds]);
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  it('the migration seeds exactly one policy row with id = 1', async () => {
    const rows = await db.query<{ id: number }[]>(`SELECT "id" FROM "rbac_policy_state"`);

    expect(rows).toEqual([{ id: 1 }]);
  });

  it('a second policy row violates the single-row CHECK', async () => {
    await expect(
      db.query(`INSERT INTO "rbac_policy_state" ("id", "version") VALUES (2, 0)`),
    ).rejects.toMatchObject({
      driverError: { code: '23514', constraint: RBAC_POLICY_STATE_SINGLE_ROW_CHECK },
    });
  });

  it('a duplicate role name violates uq_roles_name', async () => {
    const name = uniqueName('dup');
    await insertRole(name);

    const error: unknown = await db
      .query(`INSERT INTO "roles" ("name") VALUES ($1)`, [name])
      .catch((e: unknown) => e);

    expect(isUniqueViolation(error, ROLES_NAME_UNIQUE)).toBe(true);
  });

  it('a role still assigned to a user cannot be deleted (RESTRICT, not cascade)', async () => {
    const roleId = await insertRole(uniqueName('assigned'));
    const userId = await insertUser();
    await db.query(`INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2)`, [
      userId,
      roleId,
    ]);

    // ON DELETE RESTRICT reports 23001 restrict_violation (NO ACTION would be 23503).
    await expect(db.query(`DELETE FROM "roles" WHERE "id" = $1`, [roleId])).rejects.toMatchObject({
      driverError: { code: '23001', constraint: USER_ROLES_ROLE_FK },
    });
    const links = await db.query<unknown[]>(`SELECT 1 FROM "user_roles" WHERE "role_id" = $1`, [
      roleId,
    ]);
    expect(links).toHaveLength(1);
  });

  it('deleting a user removes their user_roles rows', async () => {
    const roleId = await insertRole(uniqueName('cascade'));
    const userId = await insertUser();
    await db.query(`INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2)`, [
      userId,
      roleId,
    ]);

    await db.query(`DELETE FROM "users" WHERE "id" = $1`, [userId]);

    const links = await db.query<unknown[]>(`SELECT 1 FROM "user_roles" WHERE "user_id" = $1`, [
      userId,
    ]);
    expect(links).toEqual([]);
  });
});
