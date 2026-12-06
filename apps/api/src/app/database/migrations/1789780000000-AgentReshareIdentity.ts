import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Stable identities for the re-share guard, so a source or a piece is found
 * by person, not by the current member row (a member that left and rejoined
 * gets a new row; a removed row loses authorId).
 *
 * - agent_messages."authorIdentity": the author's RoomKit user id, or for a
 *   member without an account `name:<roomId>:<lower-case name>`.
 * - "audienceReach".received: identities of every recipient (also
 *   `unverified`): user id, or for a member without an account both
 *   `member:<id>` and the name key.
 *
 * Backfill reads the current rows; a recipient row already removed keeps
 * the person keys stored in the snapshot at send time and its member key.
 * Additive and ignored by the rollback target.
 */
export class AgentReshareIdentity1789780000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "agent_messages" ADD COLUMN IF NOT EXISTS "authorIdentity" varchar(160)`);
    await queryRunner.query(`
      UPDATE "agent_messages" m
      SET "authorIdentity" = COALESCE(a."personUserId"::text, 'name:' || a."roomId"::text || ':' || lower(btrim(a."personName")))
      FROM "agent_members" a
      WHERE a."id" = m."authorId" AND m."authorIdentity" IS NULL
    `);
    await queryRunner.query(`
      UPDATE "agent_messages" m SET "audienceReach" = m."audienceReach" || jsonb_build_object('received', COALESCE((
        SELECT jsonb_agg(DISTINCT k) FROM (
          SELECT jsonb_array_elements_text(COALESCE(m."audienceReach" -> 'people', '[]'::jsonb)) AS k
          UNION SELECT 'member:' || r FROM jsonb_array_elements_text(m."recipients") r
          UNION SELECT am."personUserId"::text FROM "agent_members" am
            WHERE m."recipients" ? am."id"::text AND am."personUserId" IS NOT NULL
          UNION SELECT 'name:' || am."roomId"::text || ':' || lower(btrim(am."personName")) FROM "agent_members" am
            WHERE m."recipients" ? am."id"::text AND am."personUserId" IS NULL
        ) keys), '[]'::jsonb))
      WHERE m."audience" IS NOT NULL AND m."audienceReach" IS NOT NULL AND NOT (m."audienceReach" ? 'received')
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_agent_messages_audience_received"
      ON "agent_messages" USING gin (("audienceReach" -> 'received') jsonb_ops)
      WHERE "audience" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_agent_messages_author_identity_created"
      ON "agent_messages" ("authorIdentity", "createdAt")
      WHERE "authorIdentity" IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_agent_messages_author_identity_created"');
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_agent_messages_audience_received"');
    await queryRunner.query(`UPDATE "agent_messages" SET "audienceReach" = "audienceReach" - 'received' WHERE "audienceReach" ? 'received'`);
    await queryRunner.query('ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "authorIdentity"');
  }
}
