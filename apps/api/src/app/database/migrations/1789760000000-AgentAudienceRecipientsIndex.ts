import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Index for the re-share guard: finds every message with an audience that a
 * person received in a channel, without a recency window. Partial (only
 * messages with an audience), additive, and ignored by the rollback target.
 */
export class AgentAudienceRecipientsIndex1789760000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_agent_messages_audience_recipients"
      ON "agent_messages" USING gin ("recipients" jsonb_ops)
      WHERE "audience" IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_agent_messages_audience_recipients"');
  }
}
