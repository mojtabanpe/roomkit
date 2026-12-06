import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Corrects databases that ran an earlier form of 1789790000000, where an
 * account inferred from traces could clear "reachUnresolved": every audience
 * message with a recipient row that no longer exists is flagged again. An
 * inference never resolves the reach. Idempotent and additive.
 */
export class AgentReachUnresolvedRemoved1789800000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "agent_messages" m SET "reachUnresolved" = true
      WHERE m."audience" IS NOT NULL AND NOT m."reachUnresolved"
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(m."recipients") r
          WHERE NOT EXISTS (SELECT 1 FROM "agent_members" am WHERE am."id"::text = r))
    `);
  }

  async down(): Promise<void> {
    // Nothing to undo: the flag only adds restriction.
  }
}
