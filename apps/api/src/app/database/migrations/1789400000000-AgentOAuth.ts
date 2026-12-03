import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OAuth for the URL-only connector flow (ChatGPT, Claude): registered clients,
 * pending consent requests, one-use codes and issued access/refresh tokens.
 */
export class AgentOAuth1789400000000 implements MigrationInterface {
  name = 'AgentOAuth1789400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "agent_oauth_clients" (
        "id" uuid NOT NULL,
        "metadata" jsonb NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_agent_oauth_clients" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "agent_oauth_pending" (
        "id" character varying(64) NOT NULL,
        "clientId" uuid NOT NULL,
        "params" jsonb NOT NULL,
        "csrfHash" character varying(64) NOT NULL,
        "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_agent_oauth_pending" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_agent_oauth_pending_expires" ON "agent_oauth_pending" ("expiresAt")`,
    );
    await queryRunner.query(`
      CREATE TABLE "agent_oauth_codes" (
        "id" character varying(64) NOT NULL,
        "clientId" uuid NOT NULL,
        "connectionId" uuid NOT NULL,
        "params" jsonb NOT NULL,
        "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_agent_oauth_codes" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_agent_oauth_codes_expires" ON "agent_oauth_codes" ("expiresAt")`,
    );
    await queryRunner.query(`
      CREATE TABLE "agent_oauth_tokens" (
        "id" character varying(64) NOT NULL,
        "refreshHash" character varying(64) NOT NULL,
        "clientId" uuid NOT NULL,
        "connectionId" uuid NOT NULL,
        "scopes" jsonb NOT NULL,
        "accessExpires" TIMESTAMP WITH TIME ZONE NOT NULL,
        "refreshExpires" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_agent_oauth_tokens" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_agent_oauth_tokens_refresh" ON "agent_oauth_tokens" ("refreshHash")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_agent_oauth_tokens_access_expires" ON "agent_oauth_tokens" ("accessExpires")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "agent_oauth_tokens"`);
    await queryRunner.query(`DROP TABLE "agent_oauth_codes"`);
    await queryRunner.query(`DROP TABLE "agent_oauth_pending"`);
    await queryRunner.query(`DROP TABLE "agent_oauth_clients"`);
  }
}
