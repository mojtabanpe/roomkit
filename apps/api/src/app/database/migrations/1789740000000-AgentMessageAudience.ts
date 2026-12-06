import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Structured audience chosen by the sender ({only, exclude} team roles).
 * Additive and nullable: the rollback target ignores the column and keeps
 * reading `recipients`, which the server already filtered by the audience.
 */
export class AgentMessageAudience1789740000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "agent_messages" ADD COLUMN IF NOT EXISTS "audience" jsonb',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "audience"');
  }
}
