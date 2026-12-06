import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Re-share guard: marks audience messages whose reach is not fully known,
 * so the guard applies to every sender for them.
 *
 * For each recipient member row that no longer exists, traces are searched
 * first: on a message whose recipients include exactly one removed row, the
 * users that acknowledged it (agent_inbox_acks), handled it
 * (agent_message_handlings) or got it by webhook (agent_webhook_deliveries)
 * and are neither a known recipient nor the author tie that row to one
 * account, when exactly one such user is left. A tied account is only added
 * to "audienceReach".received (one more person bound by the guard); it never
 * allows anyone and never clears the flag. A message is flagged
 * ("reachUnresolved") when a recipient is a member without an account or a
 * removed row (verified or unverified, traced or not). Additive; ignored by
 * the rollback target.
 */
export class AgentReachUnresolved1789790000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "agent_messages" ADD COLUMN IF NOT EXISTS "reachUnresolved" boolean NOT NULL DEFAULT false`);

    // Removed recipient rows of audience messages.
    const missing: Array<{ id: string }> = await queryRunner.query(`
      SELECT DISTINCT r AS id
      FROM "agent_messages" m, jsonb_array_elements_text(m."recipients") r
      WHERE m."audience" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "agent_members" am WHERE am."id"::text = r)
    `);
    const tied = new Map<string, string | null>();
    for (const { id } of missing) {
      // Messages (any) where this is the only removed recipient, with the
      // trace users left after the known recipients and the author.
      const rows: Array<{ users: string[] | null }> = await queryRunner.query(`
        SELECT ARRAY(
          SELECT u FROM (
            SELECT a."userId"::text AS u FROM "agent_inbox_acks" a WHERE a."messageId" = m."id"
            UNION SELECT h."recipientUserId"::text FROM "agent_message_handlings" h WHERE h."messageId" = m."id"
            UNION SELECT w."userId"::text FROM "agent_webhook_deliveries" d
              JOIN "agent_webhooks" w ON w."id" = d."webhookId" WHERE d."messageId" = m."id"
          ) traces
          WHERE u IS DISTINCT FROM m."authorIdentity"
            AND u IS DISTINCT FROM m."approvedByUserId"::text
            AND u NOT IN (
              SELECT am."personUserId"::text FROM "agent_members" am
              WHERE m."recipients" ? am."id"::text AND am."personUserId" IS NOT NULL)
        ) AS users
        FROM "agent_messages" m
        WHERE m."recipients" ? $1
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(m."recipients") other
            WHERE other <> $1 AND NOT EXISTS (SELECT 1 FROM "agent_members" am WHERE am."id"::text = other))
      `, [id]);
      const candidates = new Set<string>();
      for (const { users } of rows) if (users && users.length === 1) candidates.add(users[0]);
      // Exactly one account across all its messages, else unresolved.
      tied.set(id, candidates.size === 1 ? [...candidates][0] : null);
    }
    for (const [id, user] of tied) {
      if (!user) continue;
      await queryRunner.query(`
        UPDATE "agent_messages" m
        SET "audienceReach" = COALESCE(m."audienceReach", '{"members":[],"people":[],"author":null,"owner":null}'::jsonb)
          || jsonb_build_object('received', (
            SELECT jsonb_agg(DISTINCT k) FROM (
              SELECT jsonb_array_elements_text(COALESCE(m."audienceReach" -> 'received', '[]'::jsonb)) AS k
              UNION SELECT $2::text) keys))
        WHERE m."audience" IS NOT NULL AND m."recipients" ? $1
      `, [id, user]);
    }
    // A tie is an inference: it only adds a source (more restriction), it
    // never resolves the reach. Every removed row keeps the message flagged.
    const unresolved = [...tied.keys()];
    await queryRunner.query(`
      UPDATE "agent_messages" m SET "reachUnresolved" = true
      WHERE m."audience" IS NOT NULL AND (
        m."recipients" ?| $1::text[]
        OR EXISTS (
          SELECT 1 FROM "agent_members" am
          WHERE m."recipients" ? am."id"::text AND am."personUserId" IS NULL))
    `, [unresolved]);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_agent_messages_reach_unresolved"
      ON "agent_messages" ("id")
      WHERE "audience" IS NOT NULL AND ("reachUnresolved" OR "audienceReach" IS NULL)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_agent_messages_reach_unresolved"');
    await queryRunner.query('ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "reachUnresolved"');
  }
}
