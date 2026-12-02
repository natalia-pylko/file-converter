import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateEmailConfirmations1796068342989 implements MigrationInterface {
  name = 'CreateEmailConfirmations1796068342989';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."confirmation_method" AS ENUM('otp', 'magic_link')`,
    );
    await queryRunner.query(
      `CREATE TABLE "email_confirmations" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" uuid NOT NULL, "method" "public"."confirmation_method" NOT NULL, "secret_hash" character varying(64) NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "last_sent_at" TIMESTAMP WITH TIME ZONE, "used_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_email_confirmations_user_id" UNIQUE ("user_id"), CONSTRAINT "pk_email_confirmations" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_email_confirmations_secret_hash" ON "email_confirmations" ("secret_hash") `,
    );
    await queryRunner.query(
      `ALTER TABLE "email_confirmations" ADD CONSTRAINT "fk_email_confirmations_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "email_confirmations" DROP CONSTRAINT "fk_email_confirmations_user_id"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_email_confirmations_secret_hash"`);
    await queryRunner.query(`DROP TABLE "email_confirmations"`);
    await queryRunner.query(`DROP TYPE "public"."confirmation_method"`);
  }
}
