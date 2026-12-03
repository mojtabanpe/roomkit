import { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds the optional one-token-per-person connection to agent members. */
export class AddAgentPairToken1789100000000 implements MigrationInterface {
  name = 'AddAgentPairToken1789100000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "agent_members" ADD "pairTokenHash" character varying(64)',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "ux_agent_members_pair_token" ON "agent_members" ("pairTokenHash")',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "ux_agent_members_pair_token"');
    await queryRunner.query(
      'ALTER TABLE "agent_members" DROP COLUMN "pairTokenHash"',
    );
  }
}
