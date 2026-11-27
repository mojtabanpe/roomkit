import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBillingAndPaidUntil1787900000000 implements MigrationInterface {
  name = 'AddBillingAndPaidUntil1787900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "tenants" ADD "paidUntil" TIMESTAMP WITH TIME ZONE',
    );

    await queryRunner.query(
      `CREATE TABLE "payment_orders" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "tenantId" uuid NOT NULL,
        "kind" character varying(32) NOT NULL,
        "months" integer,
        "units" integer,
        "amountRial" integer NOT NULL,
        "status" character varying(16) NOT NULL DEFAULT 'PENDING',
        "trackId" character varying(64),
        "refNumber" character varying(64),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "paidAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_payment_orders" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      'CREATE INDEX "idx_payment_orders_tenant" ON "payment_orders" ("tenantId")',
    );
    await queryRunner.query(
      'CREATE INDEX "idx_payment_orders_status_created" ON "payment_orders" ("status", "createdAt")',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "ux_payment_orders_track_id" ON "payment_orders" ("trackId") WHERE "trackId" IS NOT NULL',
    );
    await queryRunner.query(
      'ALTER TABLE "payment_orders" ADD CONSTRAINT "FK_payment_orders_tenant" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "payment_orders"');
    await queryRunner.query('ALTER TABLE "tenants" DROP COLUMN "paidUntil"');
  }
}
