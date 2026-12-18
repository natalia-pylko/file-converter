import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { UserStatus } from '@/modules/users/user-status.enum';
import { USERS_DISPLAY_NAME_CHECK } from '@/modules/users/user.entity';

import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';

describe('users table: profile columns and statuses (e2e)', () => {
  let app: NestFastifyApplication;
  let db: DataSource;

  const insert = (email: string, columns: Record<string, unknown> = {}) => {
    const all = { email, password_hash: 'x', ...columns };
    const keys = Object.keys(all);
    const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
    return db.query(
      `INSERT INTO users (${keys.join(', ')}) VALUES (${placeholders})`,
      Object.values(all),
    );
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DataSource);
  });

  beforeEach(() => truncateTables(app, 'users'));

  afterAll(() => app.close());

  it('user_status has the five statuses of the course, in order', async () => {
    const rows = await db.query<{ enumlabel: string }[]>(
      `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
       WHERE t.typname = 'user_status' ORDER BY e.enumsortorder`,
    );
    expect(rows.map((r) => r.enumlabel)).toEqual([
      'pending',
      'active',
      'blocked',
      'deleting',
      'deleted',
    ]);
    expect(rows.map((r) => r.enumlabel)).toEqual(Object.values(UserStatus));
  });

  it.each(Object.values(UserStatus))('accepts status %s', async (status) => {
    await insert(`${status}@example.com`, { status });
    const [row] = await db.query<{ status: string }[]>(
      'SELECT status FROM users WHERE email = $1',
      [`${status}@example.com`],
    );
    expect(row.status).toBe(status);
  });

  it('display_name and photo_key are NULL by default', async () => {
    await insert('a@example.com');
    const [row] = await db.query<{ display_name: null; photo_key: null }[]>(
      'SELECT display_name, photo_key FROM users',
    );
    expect(row).toEqual({ display_name: null, photo_key: null });
  });

  it('display_name: 1 and 80 code points pass, counted in characters not bytes', async () => {
    await insert('a@example.com', { display_name: 'я' });
    await insert('b@example.com', { display_name: 'я'.repeat(80) });
    const [{ count }] = await db.query<{ count: string }[]>('SELECT count(*) FROM users');
    expect(count).toBe('2');
  });

  it('display_name: 81 code points are rejected by the varchar(80) column itself', async () => {
    await expect(insert('c@example.com', { display_name: 'я'.repeat(81) })).rejects.toThrow(
      /too long for type character varying\(80\)/,
    );
  });

  it('display_name: an empty string violates the CHECK (only NULL means "not set")', async () => {
    await expect(insert('d@example.com', { display_name: '' })).rejects.toThrow(
      new RegExp(USERS_DISPLAY_NAME_CHECK),
    );
  });
});
