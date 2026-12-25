import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { SchedulerRegistry } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

import { CHALLENGE_RETENTION_TASK } from '@/modules/challenge-retention/challenge-retention.constants';
import { ChallengeRetentionSettings } from '@/modules/challenge-retention/challenge-retention.settings';
import { ChallengeRetentionWorker } from '@/modules/challenge-retention/challenge-retention.worker';

import { insertTarget, resetWorld, startViewApp, ViewApp } from '../users/users-kit';

const NOW = new Date('2026-06-01T12:00:00Z');
const TABLES = ['login_challenges', 'email_change_challenges', 'deletion_challenges'] as const;
type Table = (typeof TABLES)[number];

// Timers are off in e2e (CHALLENGE_RETENTION_ENABLED=false): each test runs the worker with its own clock.
describe('attempt retention (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let worker: ChallengeRetentionWorker;
  let days: number;
  let users = 0;

  const daysAgo = (count: number) => new Date(NOW.getTime() - count * 24 * 60 * 60 * 1000);
  // One user per row: at most one open attempt per user and table.
  const insert = async (
    table: Table,
    lastSentAt: Date,
    { open = false, createdAt = lastSentAt } = {},
  ): Promise<string> => {
    users += 1;
    const userId = await insertTarget(app, `user${users}@example.com`);
    const extra = table === 'email_change_challenges' ? ', "new_email"' : '';
    const extraValue = table === 'email_change_challenges' ? `, 'new${users}@example.com'` : '';
    const [{ id }] = await app.get(DataSource).query<{ id: string }[]>(
      `INSERT INTO "${table}" ("user_id", "method", "secret_hash", "last_sent_at", "created_at",
         "consumed_at", "consumed_reason"${extra})
       VALUES ($1, 'otp', 'hash', $2, $3, $4, $5${extraValue}) RETURNING "id"`,
      [userId, lastSentAt, createdAt, open ? null : lastSentAt, open ? null : 'confirmed'],
    );
    return id;
  };
  const remaining = async (table: Table) =>
    (
      await app.get(DataSource).query<{ id: string }[]>(`SELECT "id" FROM "${table}" ORDER BY "id"`)
    ).map((row) => row.id);

  beforeAll(async () => {
    world = await startViewApp();
    app = world.app;
    worker = app.get(ChallengeRetentionWorker);
    days = app.get(ChallengeRetentionSettings).days;
  });

  beforeEach(() => resetWorld(app));

  afterAll(async () => {
    await app?.close();
    await world?.photos.cleanup();
  });

  it('no timer runs when disabled', () => {
    expect(app.get(SchedulerRegistry).doesExist('interval', CHALLENGE_RETENTION_TASK)).toBe(false);
  });

  it.each(TABLES)(
    '%s: old closed and old open attempts go; fresh and exactly-on-the-boundary stay',
    async (table) => {
      await insert(table, daysAgo(days + 1));
      await insert(table, daysAgo(days + 1), { open: true });
      const fresh = await insert(table, daysAgo(1), { open: true });
      const boundary = await insert(table, daysAgo(days));
      // Created long ago but resent recently: the last letter decides.
      const resent = await insert(table, daysAgo(2), { createdAt: daysAgo(days + 10) });

      await expect(worker.runOnce(NOW)).resolves.toBe(2);

      expect(await remaining(table)).toEqual([fresh, boundary, resent].sort());
    },
  );

  it('cleans all three tables in one run; a second run deletes nothing', async () => {
    for (const table of TABLES) await insert(table, daysAgo(days + 5));

    await expect(worker.runOnce(NOW)).resolves.toBe(3);
    await expect(worker.runOnce(NOW)).resolves.toBe(0);

    for (const table of TABLES) expect(await remaining(table)).toEqual([]);
  });

  it('an attempt locked by another transaction is skipped, not waited for', async () => {
    const locked = await insert('login_challenges', daysAgo(days + 2));
    await insert('login_challenges', daysAgo(days + 3));
    const other = app.get(DataSource).createQueryRunner();
    await other.connect();
    await other.startTransaction();
    try {
      await other.query('SELECT 1 FROM "login_challenges" WHERE "id" = $1 FOR UPDATE', [locked]);

      await expect(worker.runOnce(NOW)).resolves.toBe(1);

      expect(await remaining('login_challenges')).toEqual([locked]);
    } finally {
      await other.rollbackTransaction();
      await other.release();
    }
    await expect(worker.runOnce(NOW)).resolves.toBe(1);
    expect(await remaining('login_challenges')).toEqual([]);
  });
});
