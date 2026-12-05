import { MigrationInterface, QueryRunner } from 'typeorm';

export class AgentDeliveryVisibility1789550000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    // Older builds of the delivery feature added this column themselves.
    await queryRunner.query(`
      ALTER TABLE "agent_messages"
      ADD COLUMN IF NOT EXISTS "deliveryRestricted" boolean NOT NULL DEFAULT false
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [state] = await queryRunner.query(`
      SELECT EXISTS (
        SELECT 1 FROM "agent_messages" WHERE "deliveryRestricted"
      ) AS "hasRestrictedMessages"
    `);
    if (state.hasRestrictedMessages) {
      throw new Error(
        'Cannot remove delivery visibility while restricted agent messages exist.',
      );
    }
    await queryRunner.query(`
      ALTER TABLE "agent_messages" DROP COLUMN "deliveryRestricted"
    `);
  }
}
