import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';

/** Empties the given tables in the test database between tests. */
export async function truncateTables(app: INestApplication, ...tables: string[]): Promise<void> {
  const list = tables.map((table) => `"${table}"`).join(', ');
  await app.get(DataSource).query(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}
