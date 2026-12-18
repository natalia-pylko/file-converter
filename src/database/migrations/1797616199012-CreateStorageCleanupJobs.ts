import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateStorageCleanupJobs1797616199012 implements MigrationInterface {
  name = 'CreateStorageCleanupJobs1797616199012';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."storage_cleanup_reason" AS ENUM('photo_replaced', 'photo_cleared', 'orphan_upload')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."storage_cleanup_status" AS ENUM('queued', 'succeeded', 'failed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "storage_cleanup_jobs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "object_key" character varying(255) NOT NULL, "reason" "public"."storage_cleanup_reason" NOT NULL, "status" "public"."storage_cleanup_status" NOT NULL DEFAULT 'queued', "attempts" integer NOT NULL DEFAULT '0', "next_attempt_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_storage_cleanup_jobs_object_key" UNIQUE ("object_key"), CONSTRAINT "ck_storage_cleanup_jobs_attempts" CHECK ("attempts" >= 0), CONSTRAINT "pk_storage_cleanup_jobs" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_storage_cleanup_jobs_due" ON "storage_cleanup_jobs" ("status", "next_attempt_at") `,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "uq_users_photo_key" UNIQUE ("photo_key")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP CONSTRAINT "uq_users_photo_key"`);
    await queryRunner.query(`DROP INDEX "public"."ix_storage_cleanup_jobs_due"`);
    await queryRunner.query(`DROP TABLE "storage_cleanup_jobs"`);
    await queryRunner.query(`DROP TYPE "public"."storage_cleanup_status"`);
    await queryRunner.query(`DROP TYPE "public"."storage_cleanup_reason"`);
  }
}
