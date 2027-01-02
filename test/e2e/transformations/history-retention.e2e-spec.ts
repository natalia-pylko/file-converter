import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { SchedulerRegistry } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

import { HistorySettings } from '@/modules/transformations/history/history.settings';
import { RETENTION_INTERVAL_NAME } from '@/modules/transformations/history/retention/history-retention.constants';
import { HistoryRetentionWorker } from '@/modules/transformations/history/retention/history-retention.worker';

import { insertTarget, resetWorld, startViewApp, ViewApp } from '../users/users-kit';

const NOW = new Date('2026-06-01T12:00:00Z');

// Timers are off in e2e (TRANSFORM_RETENTION_ENABLED=false): each test runs the worker with its own clock.
describe('transformation history retention (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let worker: HistoryRetentionWorker;
  let retentionDays: number;

  const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
  const insert = (userId: string, createdAt: Date, count = 1) =>
    app.get(DataSource).query(
      `INSERT INTO transformations (id, user_id, type, source_format, target_format, status,
         input_size, output_size, duration_ms, created_at, completed_at)
       SELECT uuid_generate_v4(), $1, 'file', 'csv', 'json', 'success', 10, 20, 15, $2, $2
       FROM generate_series(1, $3)`,
      [userId, createdAt, count],
    );
  const remaining = async () =>
    (
      await app
        .get(DataSource)
        .query<
          { user_id: string; created_at: Date }[]
        >('SELECT user_id, created_at FROM transformations ORDER BY created_at, user_id')
    ).map((row) => ({ userId: row.user_id, createdAt: row.created_at }));

  beforeAll(async () => {
    world = await startViewApp();
    app = world.app;
    worker = app.get(HistoryRetentionWorker);
    retentionDays = app.get(HistorySettings).retentionDays;
  });

  beforeEach(() => resetWorld(app));

  afterAll(async () => {
    await app?.close();
    await world?.photos.cleanup();
  });

  it('no timer runs when disabled', () => {
    expect(app.get(SchedulerRegistry).doesExist('interval', RETENTION_INTERVAL_NAME)).toBe(false);
  });

  it('deletes only what is older than the retention period', async () => {
    const userId = await insertTarget(app, 'owner@example.com');
    await insert(userId, daysAgo(retentionDays + 1));
    await insert(userId, daysAgo(retentionDays - 1));

    await expect(worker.runOnce(NOW)).resolves.toBe(1);

    expect(await remaining()).toEqual([{ userId, createdAt: daysAgo(retentionDays - 1) }]);
  });

  it('takes more than one batch in a run, for every user, and keeps fresh rows', async () => {
    const first = await insertTarget(app, 'first@example.com');
    const second = await insertTarget(app, 'second@example.com');
    await insert(first, daysAgo(retentionDays + 1), 501);
    await insert(second, daysAgo(retentionDays + 1));
    await insert(second, daysAgo(1));

    await expect(worker.runOnce(NOW)).resolves.toBe(502);

    expect(await remaining()).toEqual([{ userId: second, createdAt: daysAgo(1) }]);
  });
});
