import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Two-model delivery vote: per-recipient `unverified` tag and server-created
 * escalations. Additive with defaults, so the compatible rollback target
 * (37d3f309) keeps reading and writing these tables unchanged.
 */
export class AgentUnverifiedDelivery1789720000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "agent_messages"
      ADD COLUMN IF NOT EXISTS "unverifiedRecipients" jsonb NOT NULL DEFAULT '[]'::jsonb
    `);
    await queryRunner.query(`
      ALTER TABLE "agent_message_handlings"
      ADD COLUMN IF NOT EXISTS "automatic" boolean NOT NULL DEFAULT false
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "agent_message_handlings" DROP COLUMN IF EXISTS "automatic"');
    await queryRunner.query('ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "unverifiedRecipients"');
  }
}
