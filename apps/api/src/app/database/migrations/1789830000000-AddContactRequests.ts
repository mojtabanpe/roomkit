import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Leads from the public /contact form (demo, sales and support requests), so
 * school and company managers can reach the team without opening their mail
 * client. Additive only: rolling back drops just this table.
 */
export class AddContactRequests1789830000000 implements MigrationInterface {
  name = 'AddContactRequests1789830000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "contact_requests" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "topic" character varying(16) NOT NULL DEFAULT 'demo',
        "name" character varying(80) NOT NULL,
        "organization" character varying(120) NOT NULL,
        "contact" character varying(160) NOT NULL,
        "contactChannel" character varying(8) NOT NULL,
        "message" text NOT NULL DEFAULT '',
        "ipHash" character varying(64),
        "status" character varying(16) NOT NULL DEFAULT 'new',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_contact_requests" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      'CREATE INDEX "idx_contact_requests_created" ON "contact_requests" ("createdAt")',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "idx_contact_requests_created"');
    await queryRunner.query('DROP TABLE "contact_requests"');
  }
}
