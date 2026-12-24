import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTransformationsStorage1798141359526 implements MigrationInterface {
  name = 'AddTransformationsStorage1798141359526';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."transformation_storage_status" AS ENUM('not_requested', 'pending', 'available', 'error')`,
    );
    await queryRunner.query(
      `ALTER TABLE "transformations" ADD "storage_status" "public"."transformation_storage_status" NOT NULL DEFAULT 'not_requested'`,
    );
    await queryRunner.query(
      `ALTER TABLE "transformations" ADD "stored_file_key" character varying(64)`,
    );
    await queryRunner.query(
      `ALTER TABLE "transformations" ADD "stored_file_until" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "transformations" ADD "storage_error_code" character varying(64)`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_transformations_storage_status_until" ON "transformations" ("storage_status", "stored_file_until") `,
    );
    await queryRunner.query(
      `ALTER TABLE "transformations" ADD CONSTRAINT "ck_transformations_storage_success" CHECK ("storage_status" = 'not_requested' OR "status" = 'success')`,
    );
    await queryRunner.query(
      `ALTER TABLE "transformations" ADD CONSTRAINT "ck_transformations_storage" CHECK (("storage_status" = 'not_requested' AND "stored_file_key" IS NULL AND "stored_file_until" IS NULL AND "storage_error_code" IS NULL) OR ("storage_status" = 'pending' AND "stored_file_key" IS NOT NULL AND "stored_file_until" IS NULL AND "storage_error_code" IS NULL) OR ("storage_status" = 'available' AND "stored_file_key" IS NOT NULL AND "stored_file_until" IS NOT NULL AND "storage_error_code" IS NULL) OR ("storage_status" = 'error' AND "stored_file_key" IS NULL AND "stored_file_until" IS NULL AND "storage_error_code" IS NOT NULL))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transformations" DROP CONSTRAINT "ck_transformations_storage"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transformations" DROP CONSTRAINT "ck_transformations_storage_success"`,
    );
    await queryRunner.query(`DROP INDEX "public"."idx_transformations_storage_status_until"`);
    await queryRunner.query(`ALTER TABLE "transformations" DROP COLUMN "storage_error_code"`);
    await queryRunner.query(`ALTER TABLE "transformations" DROP COLUMN "stored_file_until"`);
    await queryRunner.query(`ALTER TABLE "transformations" DROP COLUMN "stored_file_key"`);
    await queryRunner.query(`ALTER TABLE "transformations" DROP COLUMN "storage_status"`);
    await queryRunner.query(`DROP TYPE "public"."transformation_storage_status"`);
  }
}
