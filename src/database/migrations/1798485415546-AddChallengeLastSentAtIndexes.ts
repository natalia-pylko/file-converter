import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddChallengeLastSentAtIndexes1798485415546 implements MigrationInterface {
  name = 'AddChallengeLastSentAtIndexes1798485415546';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "ix_email_change_challenges_last_sent_at" ON "email_change_challenges" ("last_sent_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_deletion_challenges_last_sent_at" ON "deletion_challenges" ("last_sent_at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_login_challenges_last_sent_at" ON "login_challenges" ("last_sent_at") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."ix_login_challenges_last_sent_at"`);
    await queryRunner.query(`DROP INDEX "public"."ix_deletion_challenges_last_sent_at"`);
    await queryRunner.query(`DROP INDEX "public"."ix_email_change_challenges_last_sent_at"`);
  }
}
