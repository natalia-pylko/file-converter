import { AddressInfo, createServer, Socket } from 'node:net';

import { DataSource, MigrationInterface, QueryRunner } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';

import { createAppDataSource } from '@/core/database/create-app-data-source';
import { runMigrations } from '@/core/database/run-migrations';
import { createDataSource } from '@/database/data-source';

const MIGRATIONS_TABLE = 'migrations_startup_test';

class SlowMigration1700000000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query('SELECT pg_sleep(0.5)');
  }
  async down(): Promise<void> {}
}

describe('Migrations at startup (e2e)', () => {
  let dataSource: DataSource | undefined;

  const { host, port, username, password, database } = createDataSource()
    .options as PostgresConnectionOptions;
  const options: PostgresConnectionOptions = {
    type: 'postgres',
    host,
    port,
    username,
    password,
    database,
    migrations: [SlowMigration1700000000000],
    migrationsTableName: MIGRATIONS_TABLE,
    migrationsRun: true,
    extra: { statement_timeout: 100 },
  };

  afterEach(async () => {
    await dataSource?.query(`DROP TABLE IF EXISTS "${MIGRATIONS_TABLE}"`);
    await dataSource?.destroy();
    dataSource = undefined;
  });

  it('a migration longer than the query limit runs, and the pool keeps its limit', async () => {
    dataSource = await (await createAppDataSource(options)).initialize();

    await expect(dataSource.query(`SELECT name FROM "${MIGRATIONS_TABLE}"`)).resolves.toEqual([
      { name: 'SlowMigration1700000000000' },
    ]);
    await expect(
      dataSource.query(`SELECT current_setting('statement_timeout') AS value`),
    ).resolves.toEqual([{ value: '100ms' }]);
  });

  it('does not run migrations when they are switched off', async () => {
    dataSource = await (
      await createAppDataSource({ ...options, migrationsRun: false })
    ).initialize();

    await expect(
      dataSource.query('SELECT to_regclass($1) AS found', [MIGRATIONS_TABLE]),
    ).resolves.toEqual([{ found: null }]);
  });

  it('a database that accepts the connection but stays silent does not hold the startup', async () => {
    const sockets: Socket[] = [];
    const silent = createServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));

    try {
      await expect(
        runMigrations({
          ...options,
          host: '127.0.0.1',
          port: (silent.address() as AddressInfo).port,
          extra: { connectionTimeoutMillis: 100 },
        }),
      ).rejects.toThrow(/timeout/i);
    } finally {
      sockets.forEach((socket) => socket.destroy());
      await new Promise((resolve) => silent.close(resolve));
    }
  });
});
