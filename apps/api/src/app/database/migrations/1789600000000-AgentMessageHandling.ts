import { MigrationInterface, QueryRunner } from 'typeorm';

export class AgentMessageHandling1789600000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "agent_messages"
      ADD COLUMN "handlingEligible" boolean NOT NULL DEFAULT false,
      ADD COLUMN "replyToMessageId" uuid,
      ADD COLUMN "idempotencyKey" uuid
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_agent_messages_idempotency"
      ON "agent_messages" ("roomId", "authorId", "idempotencyKey")
      WHERE "idempotencyKey" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TABLE "agent_message_handlings" (
        "messageId" uuid NOT NULL REFERENCES "agent_messages" ("id") ON DELETE CASCADE,
        "recipientUserId" uuid NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
        "outcome" varchar(10) NOT NULL CHECK ("outcome" IN ('replied', 'escalated')),
        "replyId" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("messageId", "recipientUserId")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_agent_handlings_recipient"
      ON "agent_message_handlings" ("recipientUserId", "createdAt")
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [state] = await queryRunner.query(`
      SELECT EXISTS (SELECT 1 FROM "agent_message_handlings")
        OR EXISTS (
          SELECT 1 FROM "agent_messages"
          WHERE "handlingEligible" OR "replyToMessageId" IS NOT NULL OR "idempotencyKey" IS NOT NULL
        ) AS "hasHandlingData"
    `);
    if (state.hasHandlingData) {
      throw new Error(
        'Cannot remove agent message handling while handling data exists.',
      );
    }
    await queryRunner.query('DROP TABLE "agent_message_handlings"');
    await queryRunner.query('DROP INDEX "ux_agent_messages_idempotency"');
    await queryRunner.query(`
      ALTER TABLE "agent_messages"
      DROP COLUMN "idempotencyKey",
      DROP COLUMN "replyToMessageId",
      DROP COLUMN "handlingEligible"
    `);
  }
}
