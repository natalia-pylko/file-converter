import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource, EntityManager } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';

import { ConfigService } from '@/core/config/config.service';
import { isDatabaseUnavailable } from '@/core/database/postgres-errors';

import { createTestApp } from '../../support/create-test-app';

describe('PostgreSQL timeouts (e2e)', () => {
  let app: NestFastifyApplication;
  let main: DataSource;
  let limited: DataSource | undefined;

  beforeAll(async () => {
    app = await createTestApp();
    main = app.get(DataSource);
  });

  afterEach(async () => {
    await limited?.destroy();
    limited = undefined;
  });

  afterAll(async () => {
    await app?.close();
  });

  const connect = async (extra: object, poolSize = 2): Promise<DataSource> => {
    const { host, port, username, password, database } = main.options as PostgresConnectionOptions;
    limited = await new DataSource({
      type: 'postgres',
      host,
      port,
      username,
      password,
      database,
      poolSize,
      extra,
    }).initialize();
    return limited;
  };

  const backendPid = async (db: DataSource | EntityManager): Promise<number> => {
    const [{ pid }] = await db.query<{ pid: number }[]>('SELECT pg_backend_pid() AS pid');
    return pid;
  };

  const waitUntilGone = async (sql: string, params: unknown[]): Promise<void> => {
    while ((await main.query<unknown[]>(sql, params)).length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };

  const expectUnavailable = async (action: Promise<unknown>): Promise<void> => {
    const config = app.get(ConfigService);
    const db = { host: config.get('POSTGRES_HOST'), port: config.get('POSTGRES_PORT') };
    const error: unknown = await action.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(Error);
    expect(isDatabaseUnavailable(error, db)).toBe(true);
  };

  it('the pool of the app runs with the configured limits', async () => {
    const config = app.get(ConfigService);
    const rows = await main.query<{ name: string; setting: string }[]>(
      `SELECT name, setting FROM pg_settings WHERE name IN
         ('statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout')`,
    );

    expect(Object.fromEntries(rows.map(({ name, setting }) => [name, Number(setting)]))).toEqual({
      statement_timeout: config.get('POSTGRES_STATEMENT_TIMEOUT_MS'),
      lock_timeout: config.get('POSTGRES_LOCK_TIMEOUT_MS'),
      idle_in_transaction_session_timeout: config.get('POSTGRES_IDLE_TX_TIMEOUT_MS'),
    });
    expect((main.options as PostgresConnectionOptions).extra).toMatchObject({
      connectionTimeoutMillis: config.get('POSTGRES_CONNECT_TIMEOUT_MS'),
    });
  });

  it.each([
    ['the server cancels a long query', { statement_timeout: 100 }],
    ['the server does not answer in time', { query_timeout: 100 }],
  ])('%s → unavailable', async (_case, extra) => {
    const db = await connect(extra);

    await expectUnavailable(db.query('SELECT pg_sleep(1)'));
  });

  it('a lock held by another transaction → unavailable', async () => {
    const db = await connect({ lock_timeout: 100 });

    await main.transaction(async (holder) => {
      await holder.query('SELECT pg_advisory_xact_lock(13)');
      await expectUnavailable(db.query('SELECT pg_advisory_xact_lock(13)'));
    });
  });

  it('no free connection in the pool → unavailable', async () => {
    const db = await connect({ connectionTimeoutMillis: 100 }, 1);
    const holder = db.createQueryRunner();
    await holder.connect();

    await expectUnavailable(db.query('SELECT 1'));

    await holder.release();
  });

  it('an idle transaction is closed → unavailable, and the pool keeps working', async () => {
    const db = await connect({ idle_in_transaction_session_timeout: 100 });

    await expectUnavailable(
      db.transaction(async (manager) => {
        const pid = await backendPid(manager);
        await waitUntilGone('SELECT 1 FROM pg_stat_activity WHERE pid = $1', [pid]);
        await manager.query('SELECT 1');
      }),
    );

    await expect(db.query('SELECT 1 AS ok')).resolves.toEqual([{ ok: 1 }]);
  });

  it('a query timed out inside a transaction → its connection leaves the pool', async () => {
    const poolOptions = (main.options as PostgresConnectionOptions).extra as object;
    const db = await connect({ ...poolOptions, query_timeout: 100 }, 1);
    let brokenPid = 0;

    await expectUnavailable(
      db.transaction(async (manager) => {
        brokenPid = await backendPid(manager);
        await manager.query('SELECT pg_sleep(0.5)');
      }),
    );
    // Wait for the server to finish the abandoned query: then a kept connection would answer.
    await waitUntilGone("SELECT 1 FROM pg_stat_activity WHERE pid = $1 AND state = 'active'", [
      brokenPid,
    ]);

    await expect(backendPid(db)).resolves.not.toBe(brokenPid);
  });
});
