import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ConfigModule } from '@/core/config/config.module';
import { ConfigService } from '@/core/config/config.service';

import { buildPoolTimeouts } from './build-pool-timeouts';
import { ClosingClient } from './closing-client';
import { createAppDataSource } from './create-app-data-source';
import { DatabaseOutageCheck } from './database-outage.check';

// Global: the outage check is needed by the error filter, the guard and many feature services.
@Global()
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',

        host: config.get('POSTGRES_HOST'),
        port: config.get('POSTGRES_PORT'),
        username: config.get('POSTGRES_USER'),
        password: config.get('POSTGRES_PASSWORD'),
        database: config.get('POSTGRES_DB'),

        entities: [__dirname + '/../../**/*.entity{.ts,.js}'],
        autoLoadEntities: true,

        migrationsTableName: 'migrations',
        migrations: [__dirname + '/../../database/migrations/*{.ts,.js}'],
        migrationsRun: config.get('POSTGRES_MIGRATIONS_RUN'),

        synchronize: config.get('POSTGRES_SYNCHRONIZE'),
        logging: config.get('POSTGRES_LOGGING'),

        extra: {
          Client: ClosingClient,
          ...buildPoolTimeouts({
            POSTGRES_CONNECT_TIMEOUT_MS: config.get('POSTGRES_CONNECT_TIMEOUT_MS'),
            POSTGRES_STATEMENT_TIMEOUT_MS: config.get('POSTGRES_STATEMENT_TIMEOUT_MS'),
            POSTGRES_LOCK_TIMEOUT_MS: config.get('POSTGRES_LOCK_TIMEOUT_MS'),
            POSTGRES_IDLE_TX_TIMEOUT_MS: config.get('POSTGRES_IDLE_TX_TIMEOUT_MS'),
          }),
        },
      }),
      dataSourceFactory(options) {
        if (!options) {
          throw new Error('Invalid options passed');
        }
        return createAppDataSource(options);
      },
    }),
  ],
  providers: [DatabaseOutageCheck],
  exports: [TypeOrmModule, DatabaseOutageCheck],
})
export class DatabaseModule {}
