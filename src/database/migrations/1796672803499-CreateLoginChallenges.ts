import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateLoginChallenges1796672803499 implements MigrationInterface {
  name = 'CreateLoginChallenges1796672803499';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."login_challenge_consumed_reason" AS ENUM('confirmed', 'replaced', 'user_inactive', 'attempts_exhausted')`,
    );
    await queryRunner.query(
      `CREATE TABLE "login_challenges" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "method" "public"."confirmation_method" NOT NULL, "secret_hash" character varying(64) NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "last_sent_at" TIMESTAMP WITH TIME ZONE NOT NULL, "consumed_at" TIMESTAMP WITH TIME ZONE, "consumed_reason" "public"."login_challenge_consumed_reason", "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_login_challenges_consumed" CHECK (("consumed_at" IS NULL) = ("consumed_reason" IS NULL)), CONSTRAINT "pk_login_challenges" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_login_challenges_user_id" ON "login_challenges" ("user_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_login_challenges_user_id_open" ON "login_challenges" ("user_id") WHERE "consumed_at" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "login_challenges" ADD CONSTRAINT "fk_login_challenges_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "login_challenges" DROP CONSTRAINT "fk_login_challenges_user_id"`,
    );
    await queryRunner.query(`DROP INDEX "public"."uq_login_challenges_user_id_open"`);
    await queryRunner.query(`DROP INDEX "public"."ix_login_challenges_user_id"`);
    await queryRunner.query(`DROP TABLE "login_challenges"`);
    await queryRunner.query(`DROP TYPE "public"."login_challenge_consumed_reason"`);
  }
}
