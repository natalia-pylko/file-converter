import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateEmailChangeChallenges1797602507071 implements MigrationInterface {
  name = 'CreateEmailChangeChallenges1797602507071';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."email_change_consumed_reason" AS ENUM('confirmed', 'replaced', 'user_inactive', 'attempts_exhausted', 'admin_override', 'email_conflict')`,
    );
    await queryRunner.query(
      `CREATE TABLE "email_change_challenges" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "new_email" character varying(254) NOT NULL, "method" "public"."confirmation_method" NOT NULL, "secret_hash" character varying(64) NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "last_sent_at" TIMESTAMP WITH TIME ZONE NOT NULL, "consumed_at" TIMESTAMP WITH TIME ZONE, "consumed_reason" "public"."email_change_consumed_reason", "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_email_change_challenges_consumed" CHECK (("consumed_at" IS NULL) = ("consumed_reason" IS NULL)), CONSTRAINT "pk_email_change_challenges" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_email_change_challenges_user_id" ON "email_change_challenges" ("user_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_email_change_challenges_user_id_open" ON "email_change_challenges" ("user_id") WHERE "consumed_at" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "email_change_challenges" ADD CONSTRAINT "fk_email_change_challenges_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "email_change_challenges" DROP CONSTRAINT "fk_email_change_challenges_user_id"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_email_change_challenges_user_id_open"`);
    await queryRunner.query(`DROP INDEX "public"."ix_email_change_challenges_user_id"`);
    await queryRunner.query(`DROP TABLE "email_change_challenges"`);
    await queryRunner.query(`DROP TYPE "public"."email_change_consumed_reason"`);
  }
}
