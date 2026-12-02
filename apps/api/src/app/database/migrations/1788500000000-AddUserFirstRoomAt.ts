import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Marks when an account first claimed a permanent room, so "first room of a
 * host" can be counted exactly once per account — even if the room is deleted
 * and another is made later. Existing accounts that already own rooms are
 * backfilled, so they are never counted as new hosts.
 */
export class AddUserFirstRoomAt1788500000000 implements MigrationInterface {
  name = 'AddUserFirstRoomAt1788500000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "users" ADD COLUMN "firstRoomAt" TIMESTAMP WITH TIME ZONE',
    );
    await queryRunner.query(
      `UPDATE "users" u SET "firstRoomAt" = r.first
         FROM (SELECT "ownerId", MIN("createdAt") AS first FROM "rooms"
               WHERE "ownerId" IS NOT NULL GROUP BY "ownerId") r
        WHERE r."ownerId" = u."id"`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "users" DROP COLUMN "firstRoomAt"');
  }
}
