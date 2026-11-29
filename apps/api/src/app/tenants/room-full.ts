import { HttpException, HttpStatus } from '@nestjs/common';

/** Machine-readable reason a platform can branch on instead of the Persian text. */
export const ROOM_FULL_CODE = 'room_full';

/**
 * 409 for a room at its participant cap. Same status and `message` as before —
 * existing clients keep working — plus `code`, so a platform can tell "full"
 * apart from other conflicts and show its own "class is full" screen instead
 * of retrying.
 */
export function roomFullException(message: string): HttpException {
  return new HttpException(
    { statusCode: HttpStatus.CONFLICT, code: ROOM_FULL_CODE, message },
    HttpStatus.CONFLICT,
  );
}
