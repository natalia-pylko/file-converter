import { randomBytes } from 'node:crypto';

import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { query } from '../../auth/registration/registration-test-kit';

/** Shared by the deletion service e2e files. */

export const newKey = (): string => randomBytes(16).toString('hex');

/** Resolves when `count` transactions wait for a lock; fails instead of hanging. */
export async function untilWaiting(app: NestFastifyApplication, count: number): Promise<void> {
  for (let i = 0; i < 500; i += 1) {
    const [row] = await query<{ count: string }>(
      app,
      `SELECT count(*) AS count FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (Number(row.count) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`never saw ${count} lock waiters`);
}

/**
 * Holds the policy row, starts the calls one by one (each is queued on a lock before the next
 * starts), then lets them go: they overlap for sure and get the lock in that order.
 */
export async function overlapped(
  app: NestFastifyApplication,
  ...calls: (() => Promise<unknown>)[]
): Promise<PromiseSettledResult<unknown>[]> {
  const holder = app.get(DataSource).createQueryRunner();
  await holder.connect();
  await holder.startTransaction();
  let results: Promise<PromiseSettledResult<unknown>[]>;
  try {
    await holder.query('SELECT 1 FROM rbac_policy_state WHERE id = 1 FOR UPDATE');
    const started: Promise<unknown>[] = [];
    for (const call of calls) {
      const running = call();
      running.catch(() => undefined);
      started.push(running);
      await untilWaiting(app, started.length);
    }
    results = Promise.allSettled(started);
  } finally {
    await holder.commitTransaction();
    await holder.release();
  }
  return results;
}
