import { DataSource, DataSourceOptions } from 'typeorm';

/** On a connection of its own: a long migration must not hit the query timeouts of the request pool. */
export async function runMigrations(options: DataSourceOptions): Promise<void> {
  const { connectionTimeoutMillis } = (options.extra ?? {}) as { connectionTimeoutMillis?: number };
  const dataSource = new DataSource({
    ...options,
    extra: { connectionTimeoutMillis },
    entities: [],
    migrationsRun: false,
    synchronize: false,
  } as DataSourceOptions);
  await dataSource.initialize();
  try {
    await dataSource.runMigrations();
  } finally {
    await dataSource.destroy();
  }
}
