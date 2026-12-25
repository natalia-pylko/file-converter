import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityMetadata } from 'typeorm';

import { UserDataErasers } from './user-data-erasers';

// By table name: core must not import the entity of the users module.
const USERS_TABLE = 'users';

@Injectable()
export class UserDataCoverageCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger('UserData');
  private uncovered: readonly string[] = [];

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly erasers: UserDataErasers,
  ) {}

  // Bootstrap comes after every `onModuleInit`: all modules have registered by now.
  onApplicationBootstrap(): void {
    const covered = this.erasers.coveredTables();
    this.uncovered = this.dataSource.entityMetadatas
      .filter((entity) => entity.tableName !== USERS_TABLE && linksToUsers(entity))
      .map((entity) => entity.tableName)
      .filter((table) => !covered.has(table))
      .sort();
    if (this.uncovered.length > 0) {
      this.logger.error({
        message: `User data without an eraser: ${this.uncovered.join(', ')}`,
        event: 'user_data_uncovered',
        tables: this.uncovered,
      });
    }
  }

  tablesWithoutEraser(): readonly string[] {
    return this.uncovered;
  }
}

// Foreign keys include junction tables; relations include the ones declared without a constraint.
const linksToUsers = (entity: EntityMetadata): boolean =>
  entity.foreignKeys.some((key) => key.referencedEntityMetadata.tableName === USERS_TABLE) ||
  entity.relations.some(
    (relation) =>
      (relation.isManyToOne || relation.isOneToOneOwner) &&
      relation.inverseEntityMetadata.tableName === USERS_TABLE,
  );
