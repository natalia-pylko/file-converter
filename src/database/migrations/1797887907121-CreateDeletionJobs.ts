import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateDeletionJobs1797887907121 implements MigrationInterface {
  name = 'CreateDeletionJobs1797887907121';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."deletion_job_status" AS ENUM('queued', 'running', 'succeeded', 'failed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "deletion_jobs" ("id" character(32) NOT NULL, "user_id" uuid NOT NULL, "status" "public"."deletion_job_status" NOT NULL DEFAULT 'queued', "tombstone_email" character varying(254) NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "lease_until" TIMESTAMP WITH TIME ZONE, "next_attempt_at" TIMESTAMP WITH TIME ZONE, "finished_at" TIMESTAMP WITH TIME ZONE, "last_error_code" character varying(64), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_deletion_jobs_tombstone_email" UNIQUE ("tombstone_email"), CONSTRAINT "uq_deletion_jobs_user_id" UNIQUE ("user_id"), CONSTRAINT "ck_deletion_jobs_finished" CHECK (("finished_at" IS NOT NULL) = ("status" = 'succeeded')), CONSTRAINT "ck_deletion_jobs_lease" CHECK (("lease_until" IS NOT NULL) = ("status" = 'running')), CONSTRAINT "ck_deletion_jobs_attempts" CHECK ("attempts" >= 0), CONSTRAINT "ck_deletion_jobs_id" CHECK ("id" ~ '^[0-9a-f]{32}$'), CONSTRAINT "pk_deletion_jobs" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_deletion_jobs_claim" ON "deletion_jobs" ("status", "next_attempt_at", "lease_until") `,
    );
    await queryRunner.query(`ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL`);
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "ck_users_deleted_anonymized" CHECK (("password_hash" IS NULL) = ("status"::text = 'deleted') AND ("status"::text <> 'deleted' OR ("display_name" IS NULL AND "photo_key" IS NULL)))`,
    );
    await queryRunner.query(
      `ALTER TABLE "deletion_jobs" ADD CONSTRAINT "fk_deletion_jobs_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // SET NOT NULL fails once anonymized rows exist: they have no hash to restore.
    await queryRunner.query(
      `ALTER TABLE "deletion_jobs" DROP CONSTRAINT "fk_deletion_jobs_user_id"`,
    );
    await queryRunner.query(`ALTER TABLE "users" DROP CONSTRAINT "ck_users_deleted_anonymized"`);
    await queryRunner.query(`ALTER TABLE "users" ALTER COLUMN "password_hash" SET NOT NULL`);
    await queryRunner.query(`DROP INDEX "public"."ix_deletion_jobs_claim"`);
    await queryRunner.query(`DROP TABLE "deletion_jobs"`);
    await queryRunner.query(`DROP TYPE "public"."deletion_job_status"`);
  }
}
