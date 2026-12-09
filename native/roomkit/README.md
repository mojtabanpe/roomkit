# Roomkit Android app

A Flutter app that shows [roomkit.ir](https://roomkit.ir) in a native Android WebView, with the Adtrace
Android SDK for install attribution.

- Package: `ir.roomkit.app`
- Flavors (dimension `store`): `direct`, `bazaar` (Cafe Bazaar), `myket`
- Builds: release uses Adtrace `PRODUCTION`, debug uses `SANDBOX`

## What the shell does

| Feature | Where |
| --- | --- |
| Loads `https://roomkit.ir/join` (the app, not the website), JavaScript on, user agent gets `RoomkitAndroid/<version> (<store>)` | `lib/main.dart` |
| Android Back goes back in the WebView, then closes the app | `PopScope` in `lib/main.dart` |
| App pages of roomkit.ir (`/join`, `/room`, `/t`, `/login`, `/register`, `/profile`, `/checkout`, `/agent-rooms`, `/admin`, `/api`), Roomkit portals, Zibal and Shaparak stay in the app; website pages (`/pricing`, `/faq`, ...), other sites, `mailto:` and `tel:` open outside; `/` loads `/join` | `lib/navigation.dart` |
| Offline page in Persian with a «تلاش مجدد» (retry) button, also for an HTTP 5xx on the page | `OfflinePage`, `isMainFrameServerError` |
| Camera and microphone for classes: only for https `roomkit.ir` / `*.roomkit.ir` pages, Android runtime permission, then grant | `_onPermissionRequest`, `isTrustedMediaOrigin` |
| Icon and splash from `brand/roomkit-logo.png` | `python3 tools/build-app-icons.py` (repo root) |
| Adtrace start (token missing or invalid: Adtrace stays off, app runs) | `android/app/src/main/kotlin/ir/roomkit/app/RoomkitApplication.kt` |

The web app sees the `RoomkitAndroid/` marker and skips its own web Adtrace SDK, so one install is not counted twice. It also registers no service worker
inside the app, so the shell's offline page is always the one users see.

## Adtrace

- SDK `io.adtrace:android-sdk:3.0.1`, plus `installreferrer:2.2` and `play-services-ads-identifier`.
- `bazaar` adds `android-sdk-plugin-cafebazaar:3.0.1` and `com.github.cafebazaar:referrersdk` (JitPack).
- `myket` adds `android-sdk-plugin-myket:3.0.1` and `ir.myket:referrersdk` (maven.myket.ir).
- Token: `ADTRACE_APP_TOKEN` environment variable, else the Gradle property in `android/gradle.properties`.
  In CI it comes from `vars.ADTRACE_APP_TOKEN || secrets.ADTRACE_APP_TOKEN`. It is a public client id.
- Sessions are tracked automatically by the SDK; ProGuard rules are in `android/app/proguard-rules.pro`.

## Build

Needs Flutter 3.47.6, JDK 17 and the Android SDK.

```sh
cd native/roomkit
flutter pub get
flutter analyze
flutter test
FLAVOR=bazaar sh scripts/build-android.sh   # build/app/outputs/flutter-apk/app-bazaar-release.apk
flutter run --flavor direct                 # debug on a device, Adtrace sandbox
```

Release signing reads `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
`ANDROID_KEY_PASSWORD`. Without them, release APKs are signed with the debug key: fine for testing, not for the stores.

## CI

`.github/workflows/android.yml` builds all three flavors, runs `flutter analyze` and `flutter test`, and uploads the
APKs as workflow artifacts. Secrets it reads: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. It does not publish to any store.
