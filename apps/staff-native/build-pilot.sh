#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
: "${ANDROID_PLATFORM_JAR:?Path to Android API 35 android.jar}"
: "${ANDROID_BUILD_TOOLS:?Path to Android SDK 35.0.1 build-tools}"
: "${JAVA_HOME:?Path to verified JDK 17 or 21}"
: "${MAZETTO_NATIVE_KEYSTORE:?Path to Staff Native signing key outside repository}"
: "${MAZETTO_NATIVE_PASS_FILE:?Path to protected signing password file}"
export PATH="$JAVA_HOME/bin:$PATH"
output="${1:-$root/build/Mazetto-Staff-Yangi-0.2.1-pilot.apk}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/unit" "$work/dex" "$(dirname "$output")"
sources="$root/src/main/java/uz/mazettofood/staff/nativeapp"
javac -encoding UTF-8 --release 17 -classpath "$ANDROID_PLATFORM_JAR" -d "$work/classes" "$sources"/*.java
if [[ -n "${MAZETTO_JSON_TEST_JAR:-}" ]]; then
  javac -encoding UTF-8 --release 17 -classpath "$work/classes:$MAZETTO_JSON_TEST_JAR:$ANDROID_PLATFORM_JAR" -d "$work/unit" "$root"/test/*.java
  for test in NativeStaffApiPolicyTest StaffCardsTest NativeRoadPreviewTest; do
    java -cp "$work/classes:$work/unit:$MAZETTO_JSON_TEST_JAR:$ANDROID_PLATFORM_JAR" "uz.mazettofood.staff.nativeapp.$test"
  done
fi
"$ANDROID_BUILD_TOOLS/aapt2" compile --dir "$root/src/main/res" -o "$work/resources.zip"
assets=()
if [[ -n "${MAZETTO_STREET_MAP_ASSETS:-}" ]]; then
  test -s "$MAZETTO_STREET_MAP_ASSETS/mazetto-map/14/manifest.txt"
  assets=(-A "$MAZETTO_STREET_MAP_ASSETS")
fi
"$ANDROID_BUILD_TOOLS/aapt2" link -o "$work/base.apk" -I "$ANDROID_PLATFORM_JAR" --manifest "$root/src/main/AndroidManifest.xml" "${assets[@]}" "$work/resources.zip"
jar cf "$work/staff.jar" -C "$work/classes" .
"$ANDROID_BUILD_TOOLS/d8" --release --min-api 26 --lib "$ANDROID_PLATFORM_JAR" --output "$work/dex" "$work/staff.jar"
for dex in "$work/dex"/classes*.dex; do
  jar --update --file "$work/base.apk" --no-manifest -C "$work/dex" "$(basename "$dex")"
done
"$ANDROID_BUILD_TOOLS/zipalign" -f -P 16 4 "$work/base.apk" "$work/aligned.apk"
"$ANDROID_BUILD_TOOLS/apksigner" sign --ks "$MAZETTO_NATIVE_KEYSTORE" --ks-key-alias mazetto-native     --ks-pass "file:$MAZETTO_NATIVE_PASS_FILE" --v4-signing-enabled false --out "$output" "$work/aligned.apk"
"$ANDROID_BUILD_TOOLS/zipalign" -c -P 16 4 "$output"
"$ANDROID_BUILD_TOOLS/apksigner" verify --verbose --print-certs "$output"
sha256sum "$output"
