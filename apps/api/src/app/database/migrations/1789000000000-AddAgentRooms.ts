import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The hidden agent-room feature: rooms, members and messages. These tables are
 * deliberately separate from the video `rooms` table so nothing in the public
 * product can list or join them.
 */
export class AddAgentRooms1789000000000 implements MigrationInterface {
  name = 'AddAgentRooms1789000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "agent_rooms" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "secret" character varying(64) NOT NULL,
        "name" character varying(120) NOT NULL,
        "enabled" boolean NOT NULL DEFAULT true,
        "teamsWebhookUrl" character varying(500),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_agent_rooms" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "ux_agent_rooms_secret" ON "agent_rooms" ("secret")',
    );

    await queryRunner.query(`
      CREATE TABLE "agent_members" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "roomId" uuid NOT NULL,
        "personName" character varying(80) NOT NULL,
        "personUserId" uuid,
        "teamRole" character varying(32) NOT NULL DEFAULT 'backend',
        "role" character varying(16) NOT NULL,
        "tokenHash" character varying(64) NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "lastSeenAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_agent_members" PRIMARY KEY ("id"),
        CONSTRAINT "FK_agent_members_room" FOREIGN KEY ("roomId")
          REFERENCES "agent_rooms"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "ux_agent_members_room_person_role" ON "agent_members" ("roomId", "personName", "role")',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "ux_agent_members_token" ON "agent_members" ("tokenHash")',
    );

    await queryRunner.query(`
      CREATE TABLE "agent_messages" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "roomId" uuid NOT NULL,
        "authorId" uuid,
        "authorName" character varying(80) NOT NULL,
        "type" character varying(16) NOT NULL,
        "status" character varying(12) NOT NULL DEFAULT 'pending',
        "body" text NOT NULL,
        "summary" character varying(300),
        "mentionIds" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "recipients" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "sections" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "approvedByUserId" uuid,
        "approvedAt" TIMESTAMP WITH TIME ZONE,
        "publishedAt" TIMESTAMP WITH TIME ZONE,
        "correctsMessageId" uuid,
        "rejectionReason" character varying(300),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_agent_messages" PRIMARY KEY ("id"),
        CONSTRAINT "FK_agent_messages_room" FOREIGN KEY ("roomId")
          REFERENCES "agent_rooms"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_agent_messages_author" FOREIGN KEY ("authorId")
          REFERENCES "agent_members"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "ix_agent_messages_room_status_created" ON "agent_messages" ("roomId", "status", "createdAt")',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "agent_messages"');
    await queryRunner.query('DROP TABLE "agent_members"');
    await queryRunner.query('DROP TABLE "agent_rooms"');
  }
}
