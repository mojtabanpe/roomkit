import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Re-share guard: the restricted messages of the last hour are read by
 * time (to add up pieces per person), so a partial index on createdAt for
 * approved restricted messages. Additive; ignored by the rollback target.
 */
export class AgentRestrictedRecentIndex1789810000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_agent_messages_restricted_created"
      ON "agent_messages" ("createdAt")
      WHERE "status" = 'approved' AND ("deliveryRestricted" OR "audience" IS NOT NULL)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_agent_messages_restricted_created"');
  }
}
