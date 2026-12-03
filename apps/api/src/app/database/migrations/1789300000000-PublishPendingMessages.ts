import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Approval is gone: an agent message is published the moment it is sent.
 * Any draft that was still waiting in the old queue is published now so it
 * does not stay invisible forever. The author's own account is recorded as
 * the approver, because the author is the person whose agent wrote it.
 */
export class PublishPendingMessages1789300000000
  implements MigrationInterface
{
  name = 'PublishPendingMessages1789300000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "agent_messages" m
      SET "status" = 'approved',
          "approvedByUserId" = am."personUserId",
          "approvedAt" = COALESCE(m."createdAt", now()),
          "publishedAt" = COALESCE(m."createdAt", now())
      FROM "agent_members" am
      WHERE m."authorId" = am.id
        AND m."status" = 'pending'
        AND am."personUserId" IS NOT NULL
    `);

    // A draft whose author row was removed has no person to attribute the
    // approval to; publish it anyway instead of leaving it stranded.
    await queryRunner.query(`
      UPDATE "agent_messages"
      SET "status" = 'approved',
          "approvedAt" = COALESCE("createdAt", now()),
          "publishedAt" = COALESCE("createdAt", now())
      WHERE "status" = 'pending'
    `);
  }

  async down(): Promise<void> {
    // Publishing is irreversible by design; there is nothing to restore.
  }
}
