import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddLoginChallengeEmailChangedReason1797610000000 implements MigrationInterface {
  name = 'AddLoginChallengeEmailChangedReason1797610000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."login_challenge_consumed_reason" ADD VALUE IF NOT EXISTS 'email_changed'`,
    );
  }

  /** Postgres cannot drop an enum value: rebuild the type; closed-by-email-change rows become `replaced`. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "login_challenges" SET "consumed_reason" = 'replaced' WHERE "consumed_reason" = 'email_changed'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."login_challenge_consumed_reason" RENAME TO "login_challenge_consumed_reason_old"`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."login_challenge_consumed_reason" AS ENUM('confirmed', 'replaced', 'user_inactive', 'attempts_exhausted')`,
    );
    await queryRunner.query(
      `ALTER TABLE "login_challenges" ALTER COLUMN "consumed_reason" TYPE "public"."login_challenge_consumed_reason" USING "consumed_reason"::"text"::"public"."login_challenge_consumed_reason"`,
    );
    await queryRunner.query(`DROP TYPE "public"."login_challenge_consumed_reason_old"`);
  }
}
