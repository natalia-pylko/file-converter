import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateDeletionChallenges1797899518256 implements MigrationInterface {
  name = 'CreateDeletionChallenges1797899518256';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."deletion_consumed_reason" AS ENUM('confirmed', 'replaced', 'attempts_exhausted', 'user_inactive', 'job_exists', 'email_changed')`,
    );
    await queryRunner.query(
      `CREATE TABLE "deletion_challenges" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "method" "public"."confirmation_method" NOT NULL, "secret_hash" character varying(64) NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "last_sent_at" TIMESTAMP WITH TIME ZONE NOT NULL, "consumed_at" TIMESTAMP WITH TIME ZONE, "consumed_reason" "public"."deletion_consumed_reason", "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_deletion_challenges_consumed" CHECK (("consumed_at" IS NULL) = ("consumed_reason" IS NULL)), CONSTRAINT "pk_deletion_challenges" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_deletion_challenges_user_id" ON "deletion_challenges" ("user_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_deletion_challenges_user_id_open" ON "deletion_challenges" ("user_id") WHERE "consumed_at" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "deletion_challenges" ADD CONSTRAINT "fk_deletion_challenges_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "deletion_challenges" DROP CONSTRAINT "fk_deletion_challenges_user_id"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_deletion_challenges_user_id_open"`);
    await queryRunner.query(`DROP INDEX "public"."ix_deletion_challenges_user_id"`);
    await queryRunner.query(`DROP TABLE "deletion_challenges"`);
    await queryRunner.query(`DROP TYPE "public"."deletion_consumed_reason"`);
  }
}
