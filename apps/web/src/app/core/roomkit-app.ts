/**
 * User-agent marker of the Roomkit Android app (native/roomkit). Inside the
 * app the native shell owns attribution (native Adtrace SDK) and offline
 * handling (its own retry page), so web features that would duplicate them
 * stay off there.
 */
export const ROOMKIT_APP_UA_MARKER = 'RoomkitAndroid/';

export function isRoomkitApp(userAgent: string | null | undefined): boolean {
  return (userAgent ?? '').includes(ROOMKIT_APP_UA_MARKER);
}
