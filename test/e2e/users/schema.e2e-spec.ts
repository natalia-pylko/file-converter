import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { DELETION_CHALLENGES_OPEN_UNIQUE } from '@/modules/users/deletion/challenge/deletion-challenge.entity';
import { DeletionConsumedReason } from '@/modules/users/deletion/challenge/deletion-consumed-reason.enum';
import { DeletionJobStatus } from '@/modules/users/deletion/job/deletion-job-status.enum';
import {
  DELETION_JOBS_ATTEMPTS_CHECK,
  DELETION_JOBS_FINISHED_CHECK,
  DELETION_JOBS_ID_CHECK,
  DELETION_JOBS_LEASE_CHECK,
  DELETION_JOBS_TOMBSTONE_EMAIL_UNIQUE,
  DELETION_JOBS_USER_ID_FK,
  DELETION_JOBS_USER_ID_UNIQUE,
} from '@/modules/users/deletion/job/deletion-job.entity';
import { EMAIL_CHANGE_CHALLENGES_OPEN_UNIQUE } from '@/modules/users/email-change/challenge/email-change-challenge.entity';
import { EmailChangeConsumedReason } from '@/modules/users/email-change/challenge/email-change-consumed-reason.enum';
import { UserStatus } from '@/modules/users/user-status.enum';
import {
  USERS_DELETED_ANONYMIZED_CHECK,
  USERS_DISPLAY_NAME_CHECK,
  USERS_PHOTO_KEY_UNIQUE,
} from '@/modules/users/user.entity';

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
    const anonymized = status === UserStatus.Deleted ? { password_hash: null } : {};
    await insert(`${status}@example.com`, { status, ...anonymized });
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

  const anonymizedCheck = {
    driverError: { code: '23514', constraint: USERS_DELETED_ANONYMIZED_CHECK },
  };

  it('a user that is not deleted must have a password hash', async () => {
    await expect(insert('a@example.com', { password_hash: null })).rejects.toMatchObject(
      anonymizedCheck,
    );
  });

  it.each([
    ['a password hash', { password_hash: 'x' }],
    ['a display_name', { password_hash: null, display_name: 'Ana' }],
    ['a photo_key', { password_hash: null, photo_key: 'k1' }],
  ])('a deleted user cannot keep %s', async (_label, columns) => {
    await expect(insert('a@example.com', { status: 'deleted', ...columns })).rejects.toMatchObject(
      anonymizedCheck,
    );
  });

  it('accepts a fully anonymized deleted row', async () => {
    await insert('a@example.com', {
      status: 'deleted',
      password_hash: null,
      display_name: null,
      photo_key: null,
    });
    const rows = await db.query<unknown[]>('SELECT status, password_hash FROM users');
    expect(rows).toEqual([{ status: 'deleted', password_hash: null }]);
  });

  it('has the five indexes of the user list, exactly as the list queries need them', async () => {
    const rows = await db.query<{ indexdef: string }[]>(
      `SELECT indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND indexname LIKE 'users\\_list\\_%' ORDER BY indexname`,
    );
    const on = 'ON public.users USING btree';
    expect(rows.map((r) => r.indexdef)).toEqual([
      `CREATE INDEX users_list_created_id_idx ${on} (created_at, id)`,
      `CREATE INDEX users_list_email_prefix_idx ${on} (email text_pattern_ops)`,
      `CREATE INDEX users_list_name_prefix_idx ${on} (lower(NORMALIZE(display_name, NFC)) text_pattern_ops) WHERE (display_name IS NOT NULL)`,
      `CREATE INDEX users_list_status_created_id_idx ${on} (status, created_at, id)`,
      `CREATE INDEX users_list_status_id_created_idx ${on} (status, id, created_at)`,
    ]);
  });

  it('keeps statistics on the name expression: without them the name index is not used', async () => {
    const rows = await db.query<{ def: string }[]>(
      `SELECT pg_get_statisticsobjdef(oid) AS def FROM pg_statistic_ext
       WHERE stxname = 'users_list_name_prefix_stats'`,
    );
    expect(rows).toEqual([
      {
        def: 'CREATE STATISTICS public.users_list_name_prefix_stats ON lower(NORMALIZE(display_name, NFC)) FROM users',
      },
    ]);
  });
});

describe('deletion_jobs table (e2e)', () => {
  let app: NestFastifyApplication;
  let db: DataSource;
  let userId: string;
  let otherUserId: string;

  const jobId = 'a'.repeat(32);
  const later = new Date('2026-12-21T10:00:00Z');

  const insertJob = (columns: Record<string, unknown> = {}) => {
    const all = {
      id: jobId,
      user_id: userId,
      tombstone_email: 'gone@example.com',
      ...columns,
    };
    const keys = Object.keys(all);
    const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
    return db.query(
      `INSERT INTO deletion_jobs (${keys.join(', ')}) VALUES (${placeholders})`,
      Object.values(all),
    );
  };
  const insertUser = async (email: string): Promise<string> => {
    const [row] = await db.query<{ id: string }[]>(
      `INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id`,
      [email],
    );
    return row.id;
  };
  const violation = (code: string, constraint: string) => ({
    driverError: { code, constraint },
  });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DataSource);
  });

  beforeEach(async () => {
    await truncateTables(app, 'deletion_jobs', 'users');
    userId = await insertUser('a@example.com');
    otherUserId = await insertUser('b@example.com');
  });

  afterAll(async () => {
    await truncateTables(app, 'deletion_jobs', 'users');
    await app.close();
  });

  it('a new job is queued with no attempts', async () => {
    await insertJob();
    const rows = await db.query<unknown[]>('SELECT status, attempts FROM deletion_jobs');
    expect(rows).toEqual([{ status: DeletionJobStatus.Queued, attempts: 0 }]);
  });

  it('accepts every planned transition of a job', async () => {
    await insertJob();
    const move = (set: string, params: unknown[] = []) =>
      db.query(`UPDATE deletion_jobs SET ${set} WHERE id = $1`, [jobId, ...params]);
    const claim = () =>
      move(`status = 'running', lease_until = $2, next_attempt_at = NULL`, [later]);
    const requeue = () =>
      move(`status = 'queued', lease_until = NULL, next_attempt_at = $2`, [later]);

    await claim();
    await requeue();
    await claim();
    await move(`status = 'failed', lease_until = NULL`);
    await requeue();
    await claim();
    await move(
      `status = 'succeeded', lease_until = NULL, next_attempt_at = NULL, finished_at = $2`,
      [later],
    );

    const rows = await db.query<unknown[]>(
      'SELECT status, lease_until, next_attempt_at, finished_at FROM deletion_jobs',
    );
    expect(rows).toEqual([
      { status: 'succeeded', lease_until: null, next_attempt_at: null, finished_at: later },
    ]);
  });

  it('allows one job per user', async () => {
    await insertJob();
    await expect(
      insertJob({ id: 'b'.repeat(32), tombstone_email: 'other@example.com' }),
    ).rejects.toMatchObject(violation('23505', DELETION_JOBS_USER_ID_UNIQUE));
  });

  it('does not reuse a tombstone email', async () => {
    await insertJob();
    await expect(insertJob({ id: 'b'.repeat(32), user_id: otherUserId })).rejects.toMatchObject(
      violation('23505', DELETION_JOBS_TOMBSTONE_EMAIL_UNIQUE),
    );
  });

  it.each([
    ['upper case', 'A'.repeat(32)],
    ['31 characters', 'a'.repeat(31)],
  ])('rejects an id with %s', async (_label, id) => {
    await expect(insertJob({ id })).rejects.toMatchObject(
      violation('23514', DELETION_JOBS_ID_CHECK),
    );
  });

  it('rejects negative attempts', async () => {
    await expect(insertJob({ attempts: -1 })).rejects.toMatchObject(
      violation('23514', DELETION_JOBS_ATTEMPTS_CHECK),
    );
  });

  it.each([
    ['running without a lease', { status: 'running' }],
    ['queued with a lease', { status: 'queued', lease_until: later }],
  ])('rejects %s', async (_label, columns) => {
    await expect(insertJob(columns)).rejects.toMatchObject(
      violation('23514', DELETION_JOBS_LEASE_CHECK),
    );
  });

  it.each([
    ['succeeded without finished_at', { status: 'succeeded' }],
    ['failed with finished_at', { status: 'failed', finished_at: later }],
  ])('rejects %s', async (_label, columns) => {
    await expect(insertJob(columns)).rejects.toMatchObject(
      violation('23514', DELETION_JOBS_FINISHED_CHECK),
    );
  });

  // 23001 restrict_violation, not 23503: PostgreSQL 18 reports RESTRICT separately.
  it('a user with a job cannot be deleted (ON DELETE RESTRICT)', async () => {
    await insertJob();
    await expect(db.query('DELETE FROM users WHERE id = $1', [userId])).rejects.toMatchObject(
      violation('23001', DELETION_JOBS_USER_ID_FK),
    );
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

describe('deletion_challenges table (e2e)', () => {
  let app: NestFastifyApplication;
  let db: DataSource;
  let userId: string;

  const openChallenge = (columns: Record<string, unknown> = {}) => {
    const all = {
      user_id: userId,
      method: 'otp',
      secret_hash: 'h'.repeat(64),
      last_sent_at: new Date('2026-12-18T10:00:00Z'),
      ...columns,
    };
    const keys = Object.keys(all);
    const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
    return db.query(
      `INSERT INTO deletion_challenges (${keys.join(', ')}) VALUES (${placeholders})`,
      Object.values(all),
    );
  };
  const closed = { consumed_at: new Date('2026-12-18T10:01:00Z'), consumed_reason: 'replaced' };
  const count = async (): Promise<string> => {
    const [row] = await db.query<{ count: string }[]>('SELECT count(*) FROM deletion_challenges');
    return row.count;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(DataSource);
  });

  beforeEach(async () => {
    await truncateTables(app, 'deletion_challenges', 'users');
    const [row] = await db.query<{ id: string }[]>(
      `INSERT INTO users (email, password_hash) VALUES ('old@example.com', 'x') RETURNING id`,
    );
    userId = row.id;
  });

  afterAll(() => app.close());

  it('allows only one open challenge per user (partial unique index)', async () => {
    await openChallenge();
    await expect(openChallenge()).rejects.toMatchObject({
      driverError: { code: '23505', constraint: DELETION_CHALLENGES_OPEN_UNIQUE },
    });
  });

  it('keeps closed challenges as history next to an open one', async () => {
    await openChallenge(closed);
    await openChallenge(closed);
    await openChallenge();
    expect(await count()).toBe('3');
  });

  it('rejects consumed_at without a reason and a reason without consumed_at', async () => {
    await expect(openChallenge({ consumed_at: new Date() })).rejects.toThrow(
      /ck_deletion_challenges_consumed/,
    );
    await expect(openChallenge({ consumed_reason: 'replaced' })).rejects.toThrow(
      /ck_deletion_challenges_consumed/,
    );
  });

  it('accepts every consumed reason', async () => {
    for (const reason of Object.values(DeletionConsumedReason)) {
      await openChallenge({ ...closed, consumed_reason: reason });
    }
    expect(await count()).toBe(String(Object.values(DeletionConsumedReason).length));
  });

  it('is removed together with its user (ON DELETE CASCADE)', async () => {
    await openChallenge();
    await db.query('DELETE FROM users WHERE id = $1', [userId]);
    expect(await count()).toBe('0');
  });
});
