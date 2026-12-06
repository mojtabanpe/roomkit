import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Exact per-message inbox acknowledgements. Additive only: the compatible
 * rollback target (37d3f309) never reads this table, so it can stay in place
 * after a binary rollback without changing what any recipient can read.
 */
export class AgentInboxAcks1789710000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "agent_inbox_acks" (
        "userId" uuid NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
        "messageId" uuid NOT NULL REFERENCES "agent_messages" ("id") ON DELETE CASCADE,
        "source" varchar(16) NOT NULL DEFAULT 'ack' CHECK ("source" IN ('ack', 'handled')),
        "ackedAt" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("userId", "messageId")
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "agent_inbox_acks"');
  }
}
