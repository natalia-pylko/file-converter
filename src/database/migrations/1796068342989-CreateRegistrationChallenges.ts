import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRegistrationChallenges1796068342989 implements MigrationInterface {
  name = 'CreateRegistrationChallenges1796068342989';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."confirmation_method" AS ENUM('otp', 'magic_link')`,
    );
    await queryRunner.query(
      `CREATE TABLE "registration_challenges" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "method" "public"."confirmation_method" NOT NULL, "secret_hash" character varying(64) NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "last_sent_at" TIMESTAMP WITH TIME ZONE, "consumed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_registration_challenges_user_id" UNIQUE ("user_id"), CONSTRAINT "pk_registration_challenges" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_registration_challenges_secret_hash" ON "registration_challenges" ("secret_hash") `,
    );
    await queryRunner.query(
      `ALTER TABLE "registration_challenges" ADD CONSTRAINT "fk_registration_challenges_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "registration_challenges" DROP CONSTRAINT "fk_registration_challenges_user_id"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_registration_challenges_secret_hash"`);
    await queryRunner.query(`DROP TABLE "registration_challenges"`);
    await queryRunner.query(`DROP TYPE "public"."confirmation_method"`);
  }
}
