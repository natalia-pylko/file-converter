import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRbac1797281099044 implements MigrationInterface {
  name = 'CreateRbac1797281099044';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "roles" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(64) NOT NULL, "description" character varying(500), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_roles_name" UNIQUE ("name"), CONSTRAINT "pk_roles" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "user_roles" ("user_id" uuid NOT NULL, "role_id" uuid NOT NULL, CONSTRAINT "pk_user_roles" PRIMARY KEY ("user_id", "role_id"))`,
    );
    await queryRunner.query(`CREATE INDEX "ix_user_roles_role_id" ON "user_roles" ("role_id") `);
    await queryRunner.query(
      `CREATE TABLE "rbac_policy_state" ("id" smallint NOT NULL, "version" bigint NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_rbac_policy_state_single_row" CHECK ("id" = 1), CONSTRAINT "pk_rbac_policy_state" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "permissions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(64) NOT NULL, "description" character varying(500), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_permissions_name" UNIQUE ("name"), CONSTRAINT "pk_permissions" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "permission_actions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "permission_id" uuid NOT NULL, "name" character varying(64) NOT NULL, CONSTRAINT "uq_permission_actions_permission_id_name" UNIQUE ("permission_id", "name"), CONSTRAINT "pk_permission_actions" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "grants" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "role_id" uuid NOT NULL, "permission_id" uuid NOT NULL, "all_actions" boolean NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_grants_role_id_permission_id" UNIQUE ("role_id", "permission_id"), CONSTRAINT "pk_grants" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_grants_permission_id" ON "grants" ("permission_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "grant_actions" ("grant_id" uuid NOT NULL, "permission_action_id" uuid NOT NULL, CONSTRAINT "pk_grant_actions" PRIMARY KEY ("grant_id", "permission_action_id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_roles" ADD CONSTRAINT "fk_user_roles_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_roles" ADD CONSTRAINT "fk_user_roles_role_id" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "permission_actions" ADD CONSTRAINT "fk_permission_actions_permission_id" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "grants" ADD CONSTRAINT "fk_grants_role_id" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "grants" ADD CONSTRAINT "fk_grants_permission_id" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_grant_actions_permission_action_id" ON "grant_actions" ("permission_action_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "grant_actions" ADD CONSTRAINT "fk_grant_actions_grant_id" FOREIGN KEY ("grant_id") REFERENCES "grants"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "grant_actions" ADD CONSTRAINT "fk_grant_actions_permission_action_id" FOREIGN KEY ("permission_action_id") REFERENCES "permission_actions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    // The single policy row: version starts at 0, bumped on every policy change.
    await queryRunner.query(`INSERT INTO "rbac_policy_state" ("id", "version") VALUES (1, 0)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "grant_actions" DROP CONSTRAINT "fk_grant_actions_permission_action_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "grant_actions" DROP CONSTRAINT "fk_grant_actions_grant_id"`,
    );
    await queryRunner.query(`ALTER TABLE "grants" DROP CONSTRAINT "fk_grants_permission_id"`);
    await queryRunner.query(`ALTER TABLE "grants" DROP CONSTRAINT "fk_grants_role_id"`);
    await queryRunner.query(
      `ALTER TABLE "permission_actions" DROP CONSTRAINT "fk_permission_actions_permission_id"`,
    );
    await queryRunner.query(`ALTER TABLE "user_roles" DROP CONSTRAINT "fk_user_roles_role_id"`);
    await queryRunner.query(`ALTER TABLE "user_roles" DROP CONSTRAINT "fk_user_roles_user_id"`);
    await queryRunner.query(`DROP INDEX "public"."ix_grant_actions_permission_action_id"`);
    await queryRunner.query(`DROP TABLE "grant_actions"`);
    await queryRunner.query(`DROP INDEX "public"."ix_grants_permission_id"`);
    await queryRunner.query(`DROP TABLE "grants"`);
    await queryRunner.query(`DROP TABLE "permission_actions"`);
    await queryRunner.query(`DROP TABLE "permissions"`);
    await queryRunner.query(`DROP TABLE "rbac_policy_state"`);
    await queryRunner.query(`DROP INDEX "public"."ix_user_roles_role_id"`);
    await queryRunner.query(`DROP TABLE "user_roles"`);
    await queryRunner.query(`DROP TABLE "roles"`);
  }
}
