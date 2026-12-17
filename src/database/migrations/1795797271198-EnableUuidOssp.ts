import { MigrationInterface, QueryRunner } from 'typeorm';

/** uuid_generate_v4() in the id defaults needs it; before, only the TypeORM driver created it at startup. */
export class EnableUuidOssp1795797271198 implements MigrationInterface {
  name = 'EnableUuidOssp1795797271198';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP EXTENSION IF EXISTS "uuid-ossp"`);
  }
}
