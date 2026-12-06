import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Index for the send_message guard: finds every unverified delivery of a
 * person in a channel without a recency window. Partial (only messages with
 * an unverified recipient), additive, and ignored by the rollback target.
 */
export class AgentUnverifiedIndex1789730000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_agent_messages_unverified_recipients"
      ON "agent_messages" USING gin ("unverifiedRecipients" jsonb_ops)
      WHERE "unverifiedRecipients" <> '[]'::jsonb
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_agent_messages_unverified_recipients"');
  }
}
