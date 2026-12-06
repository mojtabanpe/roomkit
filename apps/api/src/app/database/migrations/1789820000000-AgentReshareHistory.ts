import { MigrationInterface, QueryRunner } from 'typeorm';
import { wordPairs } from '../../agent-room/unverified-echo';

/**
 * Re-share guard, three additions (all additive; the rollback target
 * ignores them, and the trigger keeps recording while it runs):
 *
 * 1. `agent_member_exits`: every removed agent_members row (any path, also a
 *    manual DELETE or a cascade) is recorded by a trigger with its person and
 *    channel. The guard uses it to tie a removed row to its account and to
 *    count the open messages of a channel the person left in the last hour.
 * 2. `wordPairs` (text[], GIN): the counting word pairs of body and summary,
 *    so the per-person piece window reads only messages that share wording
 *    with the restricted original. NULL (rows written by the rollback build)
 *    always counts as sharing wording.
 * 3. `audienceReach` for restricted messages without an audience (private
 *    replies, narrowed deliveries): identities of their recipients, so a
 *    piece still counts after the recipient leaves and rejoins. Removed rows
 *    are tied through traces (acks, handlings, webhooks) only to add
 *    restriction. Idempotent: rows that already have a snapshot are kept.
 */
export class AgentReshareHistory1789820000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "agent_member_exits" (
        "id" bigserial PRIMARY KEY,
        "memberId" uuid NOT NULL,
        "roomId" uuid NOT NULL,
        "personUserId" uuid NULL,
        "personName" varchar(80) NOT NULL,
        "leftAt" timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query('CREATE INDEX IF NOT EXISTS "IDX_agent_member_exits_person" ON "agent_member_exits" ("personUserId", "leftAt")');
    await queryRunner.query('CREATE INDEX IF NOT EXISTS "IDX_agent_member_exits_member" ON "agent_member_exits" ("memberId")');
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "agent_member_exit_record"() RETURNS trigger AS $$
      BEGIN
        INSERT INTO "agent_member_exits" ("memberId", "roomId", "personUserId", "personName")
        VALUES (OLD."id", OLD."roomId", OLD."personUserId", OLD."personName");
        RETURN OLD;
      END $$ LANGUAGE plpgsql`);
    await queryRunner.query('DROP TRIGGER IF EXISTS "agent_member_exit_record" ON "agent_members"');
    await queryRunner.query(`
      CREATE TRIGGER "agent_member_exit_record" AFTER DELETE ON "agent_members"
      FOR EACH ROW EXECUTE FUNCTION "agent_member_exit_record"()`);

    await queryRunner.query('ALTER TABLE "agent_messages" ADD COLUMN IF NOT EXISTS "wordPairs" text[] NULL');
    // Populate wordPairs automatically when a row is inserted without them
    // (for example by the rollback build or a direct SQL insert). App writes
    // already supply countingPairs and skip this work.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "agent_message_word_pairs_fill"() RETURNS trigger AS $$
      DECLARE
        part text;
        tokens text[];
        n integer;
        pairs text[] := '{}'::text[];
        part_pairs text[];
      BEGIN
        IF TG_OP = 'INSERT' AND NEW."wordPairs" IS NOT NULL THEN
          RETURN NEW;
        END IF;
        IF TG_OP = 'UPDATE' AND NEW."wordPairs" IS NOT NULL AND NEW."wordPairs" IS DISTINCT FROM OLD."wordPairs" THEN
          RETURN NEW;
        END IF;
        FOREACH part IN ARRAY ARRAY[NEW."body", NEW."summary"] LOOP
          IF part IS NULL OR part = '' THEN CONTINUE; END IF;
          part := lower(part);
          part := regexp_replace(part, E'[\\u200c\\u200f\\u200e]', ' ', 'g');
          part := translate(part, E'يىك\\u064b\\u064c\\u064d\\u064e\\u064f\\u0650\\u0651\\u0652\\u0654', 'ییک');
          tokens := array_remove(regexp_split_to_array(part, E'[^a-z0-9\\u0621-\\u064a\\u0660-\\u0669\\u0671-\\u06d3\\u06f0-\\u06f9]+'), '');
          n := coalesce(array_length(tokens, 1), 0);
          IF n >= 2 THEN
            SELECT array_agg(DISTINCT tokens[g] || ' ' || tokens[g + 1]) INTO part_pairs FROM generate_series(1, n - 1) g;
            IF part_pairs IS NOT NULL THEN
              pairs := pairs || part_pairs;
            END IF;
          END IF;
        END LOOP;
        SELECT coalesce(array_agg(DISTINCT p), '{}'::text[]) INTO NEW."wordPairs" FROM unnest(pairs) p;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await queryRunner.query('DROP TRIGGER IF EXISTS "agent_message_word_pairs_fill" ON "agent_messages"');
    await queryRunner.query(`
      CREATE TRIGGER "agent_message_word_pairs_fill" BEFORE INSERT OR UPDATE OF "body", "summary" ON "agent_messages"
      FOR EACH ROW EXECUTE FUNCTION "agent_message_word_pairs_fill"()`);
    for (let afterId = '00000000-0000-0000-0000-000000000000'; ;) {
      const rows: Array<{ id: string; body: string; summary: string | null }> = await queryRunner.query(
        `SELECT id, body, summary FROM "agent_messages" WHERE id > $1 AND "wordPairs" IS NULL ORDER BY id LIMIT 1000`,
        [afterId],
      );
      if (rows.length === 0) break;
      await queryRunner.query(
        `UPDATE "agent_messages" m SET "wordPairs" = ARRAY(SELECT jsonb_array_elements_text(v.pairs))
         FROM jsonb_to_recordset($1::jsonb) AS v(id uuid, pairs jsonb) WHERE m.id = v.id`,
        [JSON.stringify(rows.map(({ id, body, summary }) => ({ id, pairs: [...wordPairs([body, summary])] })))],
      );
      afterId = rows[rows.length - 1].id;
    }
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_agent_messages_word_pairs"
      ON "agent_messages" USING gin ("wordPairs") WITH (fastupdate = off) WHERE "status" = 'approved'`);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_agent_messages_word_pairs_missing"
      ON "agent_messages" ("createdAt") WHERE "status" = 'approved' AND "wordPairs" IS NULL`);

    await queryRunner.query(`
      UPDATE "agent_messages" m SET "audienceReach" = jsonb_build_object(
        'members', COALESCE((
          SELECT jsonb_agg(r) FROM jsonb_array_elements_text(m."recipients") r
          WHERE NOT COALESCE(m."unverifiedRecipients", '[]'::jsonb) ? r), '[]'::jsonb),
        'people', COALESCE((
          SELECT jsonb_agg(DISTINCT COALESCE(am."personUserId"::text, 'member:' || am."id"))
          FROM "agent_members" am
          WHERE m."recipients" ? am."id"::text AND NOT COALESCE(m."unverifiedRecipients", '[]'::jsonb) ? am."id"::text), '[]'::jsonb),
        'author', (SELECT COALESCE(au."personUserId"::text, 'member:' || au."id") FROM "agent_members" au WHERE au."id" = m."authorId"),
        'owner', (SELECT r."ownerUserId"::text FROM "agent_rooms" r WHERE r."id" = m."roomId"),
        'received', COALESCE((
          SELECT jsonb_agg(DISTINCT k) FROM (
            SELECT am."personUserId"::text AS k FROM "agent_members" am
              WHERE m."recipients" ? am."id"::text AND am."personUserId" IS NOT NULL
            UNION SELECT 'member:' || r FROM jsonb_array_elements_text(m."recipients") r
            UNION SELECT 'name:' || am."roomId" || ':' || lower(btrim(am."personName")) FROM "agent_members" am
              WHERE m."recipients" ? am."id"::text AND am."personUserId" IS NULL
            UNION SELECT a."userId"::text FROM "agent_inbox_acks" a WHERE a."messageId" = m."id"
            UNION SELECT h."recipientUserId"::text FROM "agent_message_handlings" h WHERE h."messageId" = m."id"
            UNION SELECT w."userId"::text FROM "agent_webhook_deliveries" d
              JOIN "agent_webhooks" w ON w."id" = d."webhookId" WHERE d."messageId" = m."id"
            UNION SELECT pm."authorIdentity" FROM "agent_messages" pm
              WHERE pm."id" = m."replyToMessageId" AND pm."authorIdentity" IS NOT NULL
          ) keys WHERE k IS NOT NULL AND k IS DISTINCT FROM m."authorIdentity"), '[]'::jsonb))
      WHERE m."audience" IS NULL AND m."deliveryRestricted" AND m."audienceReach" IS NULL`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE "agent_messages" SET "audienceReach" = NULL WHERE "audience" IS NULL`);
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_agent_messages_word_pairs_missing"');
    await queryRunner.query('DROP INDEX IF EXISTS "IDX_agent_messages_word_pairs"');
    await queryRunner.query('DROP TRIGGER IF EXISTS "agent_message_word_pairs_fill" ON "agent_messages"');
    await queryRunner.query('DROP FUNCTION IF EXISTS "agent_message_word_pairs_fill"()');
    await queryRunner.query('ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "wordPairs"');
    await queryRunner.query('DROP TRIGGER IF EXISTS "agent_member_exit_record" ON "agent_members"');
    await queryRunner.query('DROP FUNCTION IF EXISTS "agent_member_exit_record"()');
    await queryRunner.query('DROP TABLE IF EXISTS "agent_member_exits"');
  }
}
