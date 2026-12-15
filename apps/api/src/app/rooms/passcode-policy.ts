/** Shared between API validation and web copy. */
export const PASSCODE_MIN_LENGTH = 4;
export const PASSCODE_MAX_LENGTH = 64;

/** Failed passcode tries per client IP, per room scope, in a sliding window. */
export const PASSCODE_FAIL_LIMIT = 10;
export const PASSCODE_FAIL_WINDOW_MS = 10 * 60 * 1000;