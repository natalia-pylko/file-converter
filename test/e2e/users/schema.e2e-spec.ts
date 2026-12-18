import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { EMAIL_CHANGE_CHALLENGES_OPEN_UNIQUE } from '@/modules/users/email-change/challenge/email-change-challenge.entity';
import { EmailChangeConsumedReason } from '@/modules/users/email-change/challenge/email-change-consumed-reason.enum';
import { UserStatus } from '@/modules/users/user-status.enum';
import { USERS_DISPLAY_NAME_CHECK, USERS_PHOTO_KEY_UNIQUE } from '@/modules/users/user.entity';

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

  it('photo_key is unique, while many users may have none', async () => {
    await insert('a@example.com', { photo_key: 'k1' });
    await insert('b@example.com');
    await insert('c@example.com');

    await expect(insert('d@example.com', { photo_key: 'k1' })).rejects.toMatchObject({
      driverError: { code: '23505', constraint: USERS_PHOTO_KEY_UNIQUE },
    });
  });
});

describe('email_change_challenges table (e2e)', () => {
  let app: NestFastifyApplication;
  let db: DataSource;
  let userId: string;

  const openChallenge = (columns: Record<string, unknown> = {}) => {
    const all = {
      user_id: userId,
      new_email: 'new@example.com',
      method: 'otp',
      secret_hash: 'h'.repeat(64),
      last_sent_at: new Date('2026-12-18T10:00:00Z'),
      ...columns,
    };
    const keys = Object.keys(all);
    const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
    return db.query(
      `INSERT INTO email_change_challenges (${keys.join(', ')}) VALUES (${placeholders})`,
      Object.values(all),
    );
  };
  const closed = { consumed_at: new Date('2026-12-18T10:01:00Z'), consumed_reason: 'replaced' };
  const count = async (): Promise<string> => {
    const [row] = await db.query<{ count: string }[]>(
      'SELECT count(*) FROM email_change_challenges',
    );
    return row.count;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DataSource);
  });

  beforeEach(async () => {
    await truncateTables(app, 'email_change_challenges', 'users');
    const [row] = await db.query<{ id: string }[]>(
      `INSERT INTO users (email, password_hash) VALUES ('old@example.com', 'x') RETURNING id`,
    );
    userId = row.id;
  });

  afterAll(() => app.close());

  it('allows only one open challenge per user (partial unique index)', async () => {
    await openChallenge();
    await expect(openChallenge({ new_email: 'other@example.com' })).rejects.toThrow(
      new RegExp(EMAIL_CHANGE_CHALLENGES_OPEN_UNIQUE),
    );
  });

  it('keeps closed challenges as history next to an open one', async () => {
    await openChallenge(closed);
    await openChallenge(closed);
    await openChallenge();
    expect(await count()).toBe('3');
  });

  it('rejects consumed_at without a reason and a reason without consumed_at', async () => {
    await expect(openChallenge({ consumed_at: new Date() })).rejects.toThrow(
      /ck_email_change_challenges_consumed/,
    );
    await expect(openChallenge({ consumed_reason: 'replaced' })).rejects.toThrow(
      /ck_email_change_challenges_consumed/,
    );
  });

  it('accepts every consumed reason of the course', async () => {
    for (const reason of Object.values(EmailChangeConsumedReason)) {
      await openChallenge({ ...closed, consumed_reason: reason });
    }
    expect(await count()).toBe(String(Object.values(EmailChangeConsumedReason).length));
  });

  it('is removed together with its user (ON DELETE CASCADE)', async () => {
    await openChallenge();
    await db.query('DELETE FROM users WHERE id = $1', [userId]);
    expect(await count()).toBe('0');
  });
});
