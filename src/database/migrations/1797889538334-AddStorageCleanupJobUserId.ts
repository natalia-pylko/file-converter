import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddStorageCleanupJobUserId1797889538334 implements MigrationInterface {
  name = 'AddStorageCleanupJobUserId1797889538334';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "storage_cleanup_jobs" ADD "user_id" uuid`);
    await queryRunner.query(
      `CREATE INDEX "ix_storage_cleanup_jobs_user_id" ON "storage_cleanup_jobs" ("user_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "storage_cleanup_jobs" ADD CONSTRAINT "fk_storage_cleanup_jobs_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "storage_cleanup_jobs" DROP CONSTRAINT "fk_storage_cleanup_jobs_user_id"`,
    );
    await queryRunner.query(`DROP INDEX "public"."ix_storage_cleanup_jobs_user_id"`);
    await queryRunner.query(`ALTER TABLE "storage_cleanup_jobs" DROP COLUMN "user_id"`);
  }
}
