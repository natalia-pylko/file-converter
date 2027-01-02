import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTransformationsCreatedAtIndex1798135863313 implements MigrationInterface {
  name = 'AddTransformationsCreatedAtIndex1798135863313';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "idx_transformations_created_at" ON "transformations" ("created_at") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."idx_transformations_created_at"`);
  }
}
