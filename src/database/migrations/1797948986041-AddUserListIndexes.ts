import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserListIndexes1797948986041 implements MigrationInterface {
  name = 'AddUserListIndexes1797948986041';

  // Not CONCURRENTLY: migrations run in one transaction. Writes to users wait while the indexes are built.
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "users_list_created_id_idx" ON "users" ("created_at", "id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "users_list_status_created_id_idx" ON "users" ("status", "created_at", "id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "users_list_status_id_created_idx" ON "users" ("status", "id", "created_at") `,
    );
    // The last two are written by hand: TypeORM cannot describe an operator class or an expression.
    await queryRunner.query(
      `CREATE INDEX "users_list_email_prefix_idx" ON "users" ("email" text_pattern_ops)`,
    );
    await queryRunner.query(
      `CREATE INDEX "users_list_name_prefix_idx" ON "users" (lower(normalize("display_name", NFC)) text_pattern_ops) WHERE "display_name" IS NOT NULL`,
    );
    // Without statistics on the expression the planner misjudges a name search and scans the whole table.
    await queryRunner.query(
      `CREATE STATISTICS "users_list_name_prefix_stats" ON (lower(normalize("display_name", NFC))) FROM "users"`,
    );
    await queryRunner.query(`ANALYZE "users"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP STATISTICS "public"."users_list_name_prefix_stats"`);
    await queryRunner.query(`DROP INDEX "public"."users_list_name_prefix_idx"`);
    await queryRunner.query(`DROP INDEX "public"."users_list_email_prefix_idx"`);
    await queryRunner.query(`DROP INDEX "public"."users_list_status_id_created_idx"`);
    await queryRunner.query(`DROP INDEX "public"."users_list_status_created_id_idx"`);
    await queryRunner.query(`DROP INDEX "public"."users_list_created_id_idx"`);
  }
}
