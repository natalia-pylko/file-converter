import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTransformations1797971878368 implements MigrationInterface {
  name = 'CreateTransformations1797971878368';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TYPE "public"."transformation_type" AS ENUM('file', 'image')`);
    await queryRunner.query(
      `CREATE TYPE "public"."transformation_status" AS ENUM('success', 'error')`,
    );
    await queryRunner.query(
      `CREATE TABLE "transformations" ("id" uuid NOT NULL, "user_id" uuid NOT NULL, "type" "public"."transformation_type" NOT NULL, "source_format" character varying(16) NOT NULL, "target_format" character varying(16) NOT NULL, "status" "public"."transformation_status" NOT NULL, "input_size" integer NOT NULL, "output_size" integer, "duration_ms" integer NOT NULL, "error_code" character varying(64), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "completed_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "ck_transformations_sizes" CHECK ("input_size" >= 0 AND "output_size" >= 0 AND "duration_ms" >= 0), CONSTRAINT "ck_transformations_result" CHECK (("status" = 'success' AND "output_size" IS NOT NULL AND "error_code" IS NULL) OR ("status" = 'error' AND "output_size" IS NULL AND "error_code" IS NOT NULL)), CONSTRAINT "pk_transformations" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_transformations_user_id_created_at_id" ON "transformations" ("user_id", "created_at", "id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "transformations" ADD CONSTRAINT "fk_transformations_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transformations" DROP CONSTRAINT "fk_transformations_user_id"`,
    );
    await queryRunner.query(`DROP INDEX "public"."idx_transformations_user_id_created_at_id"`);
    await queryRunner.query(`DROP TABLE "transformations"`);
    await queryRunner.query(`DROP TYPE "public"."transformation_status"`);
    await queryRunner.query(`DROP TYPE "public"."transformation_type"`);
  }
}
