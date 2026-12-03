import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Moves the room from two rows per person (spokesperson + listener) to one
 * combined `agent` row, and adds the user-level connection and channel hub
 * fields. Existing listener tokens are preserved as legacy aliases so a
 * connector that was configured before the merge keeps working.
 */
export class AddAgentHub1789200000000 implements MigrationInterface {
  name = 'AddAgentHub1789200000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "agent_rooms" ADD "ownerUserId" uuid',
    );
    await queryRunner.query(
      'ALTER TABLE "agent_rooms" ADD "teamName" character varying(120)',
    );

    await queryRunner.query(
      'ALTER TABLE "agent_members" ADD "legacyTokenHash" character varying(64)',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "ux_agent_members_legacy_token" ON "agent_members" ("legacyTokenHash")',
    );

    // Pair every old spokesperson with the listener of the same person.
    await queryRunner.query(`
      CREATE TEMP TABLE "_agent_pair_merge" AS
      SELECT
        s."roomId" AS room_id,
        s.id AS canonical_id,
        l.id AS listener_id,
        l."tokenHash" AS listener_token,
        l."personUserId" AS listener_user,
        l."pairTokenHash" AS listener_pair
      FROM "agent_members" s
      JOIN "agent_members" l
        ON l."roomId" = s."roomId"
       AND l."personName" = s."personName"
       AND l.role = 'listener'
      WHERE s.role = 'spokesperson'
    `);

    // Rewrite every recipient/mention id before deleting the listener row.
    await queryRunner.query(`
      UPDATE "agent_messages" m
      SET "recipients" = COALESCE((
        SELECT jsonb_agg(
          CASE WHEN value = p.listener_id::text
               THEN p.canonical_id::text
               ELSE value END
        )
        FROM jsonb_array_elements_text(m."recipients") AS value
      ), '[]'::jsonb)
      FROM "_agent_pair_merge" p
      WHERE m."roomId" = p.room_id
        AND m."recipients" @> to_jsonb(p.listener_id::text)
    `);
    await queryRunner.query(`
      UPDATE "agent_messages" m
      SET "mentionIds" = COALESCE((
        SELECT jsonb_agg(
          CASE WHEN value = p.listener_id::text
               THEN p.canonical_id::text
               ELSE value END
        )
        FROM jsonb_array_elements_text(m."mentionIds") AS value
      ), '[]'::jsonb)
      FROM "_agent_pair_merge" p
      WHERE m."roomId" = p.room_id
        AND m."mentionIds" @> to_jsonb(p.listener_id::text)
    `);
    await queryRunner.query(`
      UPDATE "agent_messages" m
      SET "authorId" = p.canonical_id
      FROM "_agent_pair_merge" p
      WHERE m."authorId" = p.listener_id
    `);

    await queryRunner.query(`
      UPDATE "agent_members" l
      SET "pairTokenHash" = NULL
      FROM "_agent_pair_merge" p
      WHERE l.id = p.listener_id
    `);
    await queryRunner.query(`
      UPDATE "agent_members" s
      SET role = 'agent',
          "personUserId" = COALESCE(s."personUserId", p.listener_user),
          "legacyTokenHash" = p.listener_token,
          "pairTokenHash" = COALESCE(s."pairTokenHash", p.listener_pair)
      FROM "_agent_pair_merge" p
      WHERE s.id = p.canonical_id
    `);
    await queryRunner.query(
      'DELETE FROM "agent_members" l USING "_agent_pair_merge" p WHERE l.id = p.listener_id',
    );

    // A listener-only member also becomes one combined agent.
    await queryRunner.query(
      "UPDATE \"agent_members\" SET role = 'agent' WHERE role = 'listener'",
    );

    // These two rows were pilot-only placeholders; they would make the sample
    // room show eleven members instead of nine.
    await queryRunner.query(`
      UPDATE "agent_messages" m
      SET "recipients" = COALESCE((
        SELECT jsonb_agg(value)
        FROM jsonb_array_elements_text(m."recipients") AS value
        WHERE value NOT IN (
          SELECT id::text FROM "agent_members"
          WHERE "personName" IN ('تست اتصال', 'تست غیرمالک')
        )
      ), '[]'::jsonb)
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(m."recipients") AS value
        WHERE value IN (
          SELECT id::text FROM "agent_members"
          WHERE "personName" IN ('تست اتصال', 'تست غیرمالک')
        )
      )
    `);
    await queryRunner.query(`
      UPDATE "agent_messages" m
      SET "mentionIds" = COALESCE((
        SELECT jsonb_agg(value)
        FROM jsonb_array_elements_text(m."mentionIds") AS value
        WHERE value NOT IN (
          SELECT id::text FROM "agent_members"
          WHERE "personName" IN ('تست اتصال', 'تست غیرمالک')
        )
      ), '[]'::jsonb)
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(m."mentionIds") AS value
        WHERE value IN (
          SELECT id::text FROM "agent_members"
          WHERE "personName" IN ('تست اتصال', 'تست غیرمالک')
        )
      )
    `);
    await queryRunner.query(`
      DELETE FROM "agent_members" m
      WHERE m."personName" IN ('تست اتصال', 'تست غیرمالک')
        AND NOT EXISTS (
          SELECT 1 FROM "agent_messages" msg WHERE msg."authorId" = m.id
        )
    `);

    await queryRunner.query('DROP TABLE "_agent_pair_merge"');

    await queryRunner.query(`
      CREATE TABLE "agent_connections" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId" uuid NOT NULL,
        "tokenHash" character varying(64) NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "lastSeenAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_agent_connections" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "ux_agent_connections_user" ON "agent_connections" ("userId")',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "ux_agent_connections_token" ON "agent_connections" ("tokenHash")',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // The pair merge is intentionally not reversed: restoring two rows would
    // require inventing a second token and duplicating the history.
    await queryRunner.query('DROP TABLE "agent_connections"');
    await queryRunner.query('DROP INDEX "ux_agent_members_legacy_token"');
    await queryRunner.query(
      'ALTER TABLE "agent_members" DROP COLUMN "legacyTokenHash"',
    );
    await queryRunner.query('ALTER TABLE "agent_rooms" DROP COLUMN "teamName"');
    await queryRunner.query(
      'ALTER TABLE "agent_rooms" DROP COLUMN "ownerUserId"',
    );
  }
}
