import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserProfileFields1797450000000 implements MigrationInterface {
  name = 'AddUserProfileFields1797450000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Allowed inside a transaction (Postgres 12+) as long as the new values are not used in it.
    await queryRunner.query(`ALTER TYPE "public"."user_status" ADD VALUE IF NOT EXISTS 'blocked'`);
    await queryRunner.query(`ALTER TYPE "public"."user_status" ADD VALUE IF NOT EXISTS 'deleting'`);
    await queryRunner.query(`ALTER TYPE "public"."user_status" ADD VALUE IF NOT EXISTS 'deleted'`);
    await queryRunner.query(`ALTER TABLE "users" ADD "display_name" character varying(80)`);
    await queryRunner.query(`ALTER TABLE "users" ADD "photo_key" character varying(255)`);
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "ck_users_display_name_length" CHECK (char_length("display_name") BETWEEN 1 AND 80)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP CONSTRAINT "ck_users_display_name_length"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "photo_key"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "display_name"`);
    // The enum values stay: Postgres cannot drop a value from an enum type.
  }
}
