import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Snapshot of who a message with an audience reached when it was sent, for
 * the re-share guard (so a later role, membership or owner change does not
 * widen it). Additive nullable column, ignored by the rollback target.
 *
 * Backfill for older audience messages: recipients without the unverified
 * tag; their person keys, the author and the owner are read from the
 * current rows (the best that is still known; a removed member keeps only
 * its member id).
 */
export class AgentAudienceReach1789770000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "agent_messages" ADD COLUMN IF NOT EXISTS "audienceReach" jsonb`);
    await queryRunner.query(`
      UPDATE "agent_messages" m SET "audienceReach" = jsonb_build_object(
        'members', COALESCE((
          SELECT jsonb_agg(r) FROM jsonb_array_elements_text(m."recipients") r
          WHERE NOT (m."unverifiedRecipients" ? r)), '[]'::jsonb),
        'people', COALESCE((
          SELECT jsonb_agg(DISTINCT COALESCE(am."personUserId"::text, 'member:' || am."id"::text))
          FROM "agent_members" am
          WHERE m."recipients" ? am."id"::text AND NOT (m."unverifiedRecipients" ? am."id"::text)), '[]'::jsonb),
        'author', (
          SELECT to_jsonb(COALESCE(a."personUserId"::text, 'member:' || a."id"::text))
          FROM "agent_members" a WHERE a."id" = m."authorId"),
        'owner', (SELECT to_jsonb(r."ownerUserId"::text) FROM "agent_rooms" r WHERE r."id" = m."roomId")
      )
      WHERE m."audience" IS NOT NULL AND m."audienceReach" IS NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "audienceReach"`);
  }
}
