/** Keep in sync with `apps/api/src/app/rooms/passcode-policy.ts`. */
export const PASSCODE_MIN_LENGTH = 4;
export const PASSCODE_MAX_LENGTH = 64;

export const PASSCODE_TOO_SHORT =
  'رمز اتاق خصوصی باید حداقل ۴ کاراکتر باشد.';

export const PASSCODE_TOO_LONG = `رمز اتاق حداکثر ${PASSCODE_MAX_LENGTH} کاراکتر می‌تواند باشد.`;

export const ROOM_ALREADY_EXISTS_MESSAGE =
  'این اتاق از قبل در لیست شماست. برای تغییر رمز یا خصوصی کردن آن، از صفحهٔ پروفایل استفاده کنید.';