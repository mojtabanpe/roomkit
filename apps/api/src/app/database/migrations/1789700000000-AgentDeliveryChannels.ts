import { MigrationInterface, QueryRunner } from 'typeorm';

export class AgentDeliveryChannels1789700000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "agent_message_handlings"
      ADD COLUMN IF NOT EXISTS "reason" varchar(300),
      ADD COLUMN IF NOT EXISTS "draftReply" text
    `);

    await queryRunner.query(`
      CREATE TABLE "agent_inbox_checkpoints" (
        "userId" uuid NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
        "channelKey" varchar(64) NOT NULL,
        "lastCreatedAt" timestamptz NOT NULL,
        "lastMessageId" uuid NOT NULL,
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("userId", "channelKey")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "agent_webhooks" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "userId" uuid NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
        "roomId" uuid REFERENCES "agent_rooms" ("id") ON DELETE CASCADE,
        "kind" varchar(24) NOT NULL DEFAULT 'webhook' CHECK ("kind" IN ('webhook', 'mcp_event')),
        "url" varchar(512) NOT NULL,
        "secret" varchar(128) NOT NULL,
        "eventTypes" jsonb NOT NULL DEFAULT '["message.delivered"]'::jsonb,
        "active" boolean NOT NULL DEFAULT true,
        "failureCount" int NOT NULL DEFAULT 0,
        "lastFailureAt" timestamptz,
        "lastError" varchar(300),
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_agent_webhooks_user_active"
      ON "agent_webhooks" ("userId", "active")
    `);

    await queryRunner.query(`
      CREATE TABLE "agent_webhook_deliveries" (
        "webhookId" uuid NOT NULL REFERENCES "agent_webhooks" ("id") ON DELETE CASCADE,
        "messageId" uuid NOT NULL REFERENCES "agent_messages" ("id") ON DELETE CASCADE,
        "eventId" varchar(80) NOT NULL,
        "status" varchar(16) NOT NULL CHECK ("status" IN ('delivered', 'failed')),
        "attempts" int NOT NULL DEFAULT 1,
        "lastStatusCode" int,
        "lastError" varchar(300),
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "deliveredAt" timestamptz,
        PRIMARY KEY ("webhookId", "messageId")
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "agent_webhook_deliveries"');
    await queryRunner.query('DROP TABLE IF EXISTS "agent_webhooks"');
    await queryRunner.query('DROP TABLE IF EXISTS "agent_inbox_checkpoints"');
    await queryRunner.query(`
      ALTER TABLE "agent_message_handlings"
      DROP COLUMN IF EXISTS "draftReply",
      DROP COLUMN IF EXISTS "reason"
    `);
  }
}
