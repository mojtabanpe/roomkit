# Roomkit Adtrace events

Web SDK runs on **roomkit.ir** in the browser. The Android app (`ir.roomkit.app`) uses the **native** SDK; the site detects `RoomkitAndroid/` in the user agent and forwards conversion events through a WebView JavaScript channel.

## Panel setup (Ads)

1. In [panel.adtrace.io](https://panel.adtrace.io), open Roomkit app **#3186** (token `64x06ishtz5w`).
2. For each row below, create an event (Settings → Events) with the **same name** and copy its **event token** into:
   - [`adtrace-events.json`](./adtrace-events.json) (Android APK embeds this file), and
   - `ADTRACE_EVENT_TOKEN_DEFAULTS` in `apps/web/src/app/core/adtrace-events.ts` (web bundle).
3. Optional: override tokens on the live site via  
   `<meta name="roomkit-adtrace-events" content='{"sign_up":"abc123",...}'>` in `apps/web/src/index.html` without redeploying the web app.

Until tokens are filled in, the code calls are no-ops (install/session attribution still works).

## Event catalog

| Key | Unique? | When it fires | Code location |
| --- | --- | --- | --- |
| `landing_view` | No | Homepage shown | `apps/web/.../landing.ts` → `ngOnInit` |
| `cta_create_room` | No | User taps “ساخت اتاق” on homepage | `landing.ts` |
| `cta_guest_join` | No | User taps guest join on homepage | `landing.ts` |
| `register_view` | No | Register screen opens | `auth-page.ts` → `ngOnInit` |
| `register_submit` | No | Register form submitted (before API) | `auth-page.ts` |
| `sign_up` | Yes | Register API succeeds | `auth-page.ts` after `auth.register` |
| `tenant_sign_up` | Yes | Tenant workspace created on `/tenant/register` | `tenant-signup.ts` after API success |
| `first_room_created` | Yes | First saved room claimed (`POST /api/rooms`) | `lobby.ts` → `claimRoom` |
| `purchase_started` | No | Redirect to Zibal checkout | `tenant-signup.ts` before `location.assign` |
| `purchase` | Yes | Paid plan checkout started **or** free tenant activated without gateway | `tenant-signup.ts` (paid: revenue = toman × 10, `currency=IRR`) |

**Not covered yet:** payment success after returning from Zibal on `tenant.roomkit.ir` (separate app). Add there when tenant panel gets the same helper.

## Android

- SDK `io.adtrace:android-sdk:3.0.1` in `native/roomkit/android/app/build.gradle.kts`.
- Init: `RoomkitApplication.kt` (`AdTrace.onCreate`).
- Custom events from the WebView: `RoomkitAdtrace` JS channel → Kotlin `AdtraceEventTracker.kt` (reads the same JSON baked into `BuildConfig`).