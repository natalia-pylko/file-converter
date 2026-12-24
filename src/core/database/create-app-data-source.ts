import { DataSource, DataSourceOptions } from 'typeorm';
import { addTransactionalDataSource, deleteDataSourceByName } from 'typeorm-transactional';

import { runMigrations } from './run-migrations';

/** Migrations run first, on their own connection; the pool of the app opens after them. */
export async function createAppDataSource(options: DataSourceOptions): Promise<DataSource> {
  if (options.migrationsRun) {
    await runMigrations(options);
  }

  deleteDataSourceByName('default');

  return addTransactionalDataSource(new DataSource({ ...options, migrationsRun: false }));
}
