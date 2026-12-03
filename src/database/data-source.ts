import 'reflect-metadata';
import 'dotenv/config';

import { DataSource } from 'typeorm';

/** For the TypeORM CLI and e2e global setup, without booting Nest (the app uses DatabaseModule). */
export function createDataSource(database = process.env.POSTGRES_DB): DataSource {
  return new DataSource({
    type: 'postgres',
    host: process.env.POSTGRES_HOST,
    port: Number(process.env.POSTGRES_PORT),
    username: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database,

    entities: [__dirname + '/../**/*.entity{.ts,.js}'],

    migrationsTableName: 'migrations',
    migrations: [__dirname + '/migrations/*{.ts,.js}'],

    synchronize: false,
    logging: process.env.POSTGRES_LOGGING === 'true',
  });
}

export default createDataSource();
