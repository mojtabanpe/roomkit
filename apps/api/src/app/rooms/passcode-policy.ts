/** Shared between API validation and web copy. */
export const PASSCODE_MIN_LENGTH = 4;
export const PASSCODE_MAX_LENGTH = 64;

/**
 * Wrong passcode guesses per client IP, per room scope, in a sliding window.
 * Empty submissions do not count. With nginx real-IP fixed, school NAT still
 * shares one address — 20 wrong guesses per room per 10 minutes is enough
 * for a few students mistyping without locking the whole class on link opens.
 */
export const PASSCODE_FAIL_LIMIT = 20;
export const PASSCODE_FAIL_WINDOW_MS = 10 * 60 * 1000;