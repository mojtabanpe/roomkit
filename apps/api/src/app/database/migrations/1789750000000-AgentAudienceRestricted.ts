import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every message sent with a structured audience is a restricted delivery.
 * 89bd7a1 stored some of them (with a direct mention of an allowed person)
 * as unrestricted, so the panel and the rollback build showed them to the
 * whole channel. Data only, additive and idempotent: it sets the flag the
 * rollback target already reads.
 */
export class AgentAudienceRestricted1789750000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "agent_messages" SET "deliveryRestricted" = true
       WHERE "audience" IS NOT NULL AND NOT "deliveryRestricted"`,
    );
  }

  async down(): Promise<void> {
    // Not reverted: a restricted flag is the safe value in both versions.
  }
}
