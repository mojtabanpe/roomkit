#!/bin/sh
# Builds one release APK of the Roomkit Android app.
#   FLAVOR=direct|bazaar|myket (default direct); extra arguments go to `flutter build apk`.
# Release signing: ANDROID_KEYSTORE_PATH + ANDROID_KEYSTORE_PASSWORD + ANDROID_KEY_ALIAS + ANDROID_KEY_PASSWORD.
#   Without them the APK is signed with the debug key (fine for testing, not for the stores).
# Adtrace: ADTRACE_APP_TOKEN overrides the token in android/gradle.properties; to build without Adtrace pass
#   -PADTRACE_APP_TOKEN= through `--android-project-arg`, or empty the property.
set -eu
cd "$(dirname "$0")/.."

FLAVOR="${FLAVOR:-direct}"
case "$FLAVOR" in
  direct|bazaar|myket) ;;
  *) echo "Unknown FLAVOR '$FLAVOR' (use direct, bazaar or myket)" >&2; exit 2 ;;
esac

if [ -z "${ANDROID_KEYSTORE_PATH:-}" ]; then
  echo "Note: no release keystore, signing with the debug key." >&2
fi

flutter build apk --release --flavor "$FLAVOR" "$@"
ls -l build/app/outputs/flutter-apk/app-*"$FLAVOR"-release.apk
